"""Isolated worker. Inputs are data and an allowlisted graph, never Python expressions."""
import ctypes as ct
import hashlib
import json
import math
import os
from pathlib import Path
import sys
import time

import numpy as np


def emit(event, **data):
    print(json.dumps(dict(event=event, **data), ensure_ascii=True, allow_nan=False), flush=True)


def validate(plan):
    allowed = {"input", "features", "conv", "residual", "unet", "attention", "aspp",
               "dropout", "mlp", "merge", "add", "pool", "upsample", "head", "loss", "train"}
    nodes = plan["nodes"]
    if plan.get("norm") not in ("zscore","minmax","symlog"):
        raise ValueError("请选择归一化方式")
    if not 4 <= len(nodes) <= 32:
        raise ValueError("需要 4–32 个积木")
    seen = {}
    for node in nodes:
        name, kind = node["id"], node["kind"]
        if not isinstance(name, str) or not name.isalnum() or name in seen or kind not in allowed:
            raise ValueError("未知或重复的积木")
        inputs = node.get("inputs", [])
        if any(seen.get(k,{}).get("kind") in ("head","loss","train") for k in inputs) and kind not in ("loss","train"):
            raise ValueError("输出端仅允许连接约束和训练器")
        if len(inputs) > 4 or any(k not in seen for k in inputs) or bool(inputs) == (kind == "input"):
            raise ValueError("连线缺失或形成循环")
        if len(inputs) != len(set(inputs)) or (kind not in ("merge","add") and len(inputs)>1):
            raise ValueError("请用融合块连接分支")
        if kind in ("merge","add") and len(inputs)<2:
            raise ValueError("融合块需要至少两条输入")
        if kind in ("loss","train") and seen[inputs[0]]["kind"] != ("head" if kind=="loss" else "loss"):
            raise ValueError("请连接输出、物理约束和训练器")
        if node.get("branch") and (kind!="features" or plan["target"]!="both" or node["branch"] not in ("grav","mag") or seen[inputs[0]]["kind"]!="input"):
            raise ValueError("分场特征必须直接连接重磁联合输入")
        if not 1 <= node.get("width",8) <= 64 or node.get("kernel",3) not in (1,3,5):
            raise ValueError("通道应为 1–64，卷积核为 1、3 或 5")
        if not 0 <= node.get("drop",.1) <= .8:
            raise ValueError("失活概率应在 0–0.8")
        seen[name]=node
    if nodes[-1]["kind"]!="train" or any(sum(n["kind"]==k for n in nodes)!=1 for k in ("input","head","loss","train")):
        raise ValueError("需要唯一的数据源、输出、约束和训练器")
    live={nodes[-1]["id"]}
    for node in reversed(nodes):
        if node["id"] not in live:
            raise ValueError("有未接入输出的积木")
        live.update(node["inputs"])
    for key,a,b in (("epochs",1,5000),("samples",8,512),("lr",1e-6,.1),("noise",0,.5),
                    ("physics",0,100),("smooth",0,50),("cross",0,50),("mc",1,50)):
        if key in ("samples","epochs","mc") and type(plan[key]) is not int:
            raise ValueError("轮数和样本数必须是整数")
        if not a<=plan[key]<=b:
            raise ValueError("训练参数越界 "+key)


def sensitivity(path, a, n, m):
    if n*m>4000000 or len(a)!=52+3*n or not np.isfinite(a).all():
        raise ValueError("本地训练限制为 400 万个灵敏度系数")
    data=np.ascontiguousarray(a,dtype=np.float64)
    response=np.empty((2,n,m),np.float64)
    fn=ct.CDLL(str(path)).sensitivity
    fn.argtypes=[ct.c_void_p,ct.c_size_t,ct.c_void_p,ct.c_size_t,ct.c_void_p]
    status=fn(data.ctypes.data,len(data),response.ctypes.data,m*n,ct.byref(ct.c_int()))
    if status or not np.isfinite(response).all():
        raise ValueError("几何或灵敏度计算失败")
    return response


def network(plan, dims, inputs, outputs):
    import torch
    from torch import nn
    import torch.nn.functional as F
    conv=nn.Conv3d if dims==3 else nn.Conv2d
    pool=nn.AvgPool3d if dims==3 else nn.AvgPool2d
    class Block(nn.Module):
        def __init__(self, node, channels):
            super().__init__()
            k=node["kind"]
            self.kind=k
            width=int(node.get("width",8))
            size=int(node.get("kernel",3))
            def layer(a,b,d=1):
                return nn.Sequential(conv(a,b,size,padding=d*(size//2),dilation=d),nn.SiLU())
            self.width=width
            if k in ("residual","unet","aspp"):
                self.base=layer(channels,width)
                self.deep=nn.Sequential(layer(width,width,2 if k=="aspp" else 1),layer(width,width,3 if k=="aspp" else 1))
                self.pool=pool(2)
                if k=="unet":
                    self.join=conv(width*2,width,1)
            elif k=="merge" and node.get("linear"):
                self.op=conv(channels,width,1)
            elif k=="attention":
                self.width=channels
                self.fc=conv(channels,channels,1)
            elif k=="dropout":
                self.width=channels
                self.op=nn.Dropout(node.get("drop",.1))
            elif k=="head":
                self.width=outputs
                self.op=nn.Sequential(conv(channels,outputs,1),nn.Tanh())
            elif k in ("pool","upsample"):
                self.width=channels
                self.op=pool(2) if k=="pool" else nn.Upsample(scale_factor=2)
            elif k=="mlp":
                self.op=nn.Sequential(conv(channels,width,1),nn.Tanh(),conv(width,width,1),nn.Tanh())
            else:
                self.op=layer(channels,width)
        def forward(self,x):
            if self.kind in ("residual","unet","aspp"):
                y=self.base(x)
                if self.kind=="unet":
                    deep=F.interpolate(self.deep(self.pool(y)),size=y.shape[2:],mode="nearest")
                    return self.join(torch.cat([y,deep],1))
                return y+self.deep(y)
            if self.kind=="attention":
                return x*torch.sigmoid(self.fc(x.mean(tuple(range(2,x.ndim)),keepdim=True)))
            return self.op(x)
    class Graph(nn.Module):
        def __init__(self):
            super().__init__()
            self.capture=None
            self.layers=nn.ModuleList()
            self.nodes=plan["nodes"][1:-2]
            sizes={plan["nodes"][0]["id"]:inputs}
            for node in self.nodes:
                channels=[sizes[i] for i in node["inputs"]]
                if node["kind"]=="add" and len(set(channels))!=1:
                    raise ValueError("相加前通道数不相同，请按自动对齐")
                count=channels[0] if node["kind"]=="add" else sum(channels)
                if node.get("branch"):count-=1+int(plan.get("prior",False))
                b=Block(node,count)
                if node.get("freeze"):b.requires_grad_(False)
                self.layers.append(b)
                sizes[node["id"]]=b.width
        def forward(self,x):
            features={plan["nodes"][0]["id"]:x}
            for node,block in zip(self.nodes,self.layers):
                a=[features[i] for i in node["inputs"]]
                if node.get("branch"):
                    i=int(node["branch"]=="mag")
                    a=[x[:,i:i+1],x[:,2:]]
                    if plan.get("prior"):a=[a[0],x[:,2:-2],x[:,-2:-1] if i==0 else x[:,-1:]]
                elif len(a)>1:
                    a=[a[0]]+[F.interpolate(t,size=a[0].shape[2:],mode="nearest") for t in a[1:]]
                if node["kind"]=="upsample" and any(s*2>t for s,t in zip(a[0].shape[2:],x.shape[2:])):
                    raise ValueError("上采样超过网格大小，请先下采样")
                y=block(sum(a) if node["kind"]=="add" else torch.cat(a,1))
                features[node["id"]]=y
            if self.capture is not None:
                for key,value in features.items():
                    image=value[0,0]
                    if image.ndim==3:image=image[image.shape[0]//2]
                    self.capture[key]=image.cpu().numpy()
            return F.interpolate(y,size=x.shape[2:],mode="nearest")
    return Graph()


def run(job,root,dll):
    start=time.monotonic()
    plan=job["plan"]
    validate(plan)
    cfg=job["cfg"]
    shape=(cfg["nz"],cfg["ny"],cfg["nx"]) if cfg["ny"]>1 else (cfg["nz"],cfg["nx"])
    m=math.prod(shape)
    if min(shape)<4 or m>32768:
        raise ValueError("每轴至少 4 格，最多 32768 个体元")
    if m*sum(node.get("width",8) for node in plan["nodes"])>8000000:
        raise ValueError("网络激活量超限，请减少通道或体元")
    if m*plan["samples"]*(len(shape)*2+5)>32000000:
        raise ValueError("样本缓存超限，请减少样本数或网格")
    n=job["n"]
    channels=cfg["channels"]
    ids=[["grav","mag"].index(k) for k in channels]
    raw=np.fromfile(root/"input.bin",dtype="<f8")
    count=job.get("batchCount",1)
    if not 1<=count<=32 or (count>1 and job["action"]!="infer"):
        raise ValueError("批量推理数量无效")
    extra=raw[52+5*n+3*m:].reshape(count-1,2,n)[:,ids]
    if not np.isfinite(extra).all():raise ValueError("批量观测值无效")
    raw=raw[:52+5*n+3*m]
    kernel=raw[:52+3*n]
    if not np.isfinite(raw).all() or len(raw)!=52+5*n+m+2*m:
        raise ValueError("快照长度或数值无效")
    obs=raw[52+3*n:52+5*n].reshape(2,n)[ids]
    mask=raw[52+5*n:52+5*n+m]
    prior=raw[-2*m:].reshape(2,m)[ids]
    limits=np.asarray([cfg["limits"][k] for k in channels],np.float64)
    center=limits.mean(1)[:,None]
    scale=(limits[:,1:]-limits[:,:1])/2
    if (scale<=0).any() or mask.sum()==0:
        raise ValueError("请检查物性界限和空气掩膜")
    emit("status",text="计算 Rust 正演核")
    G=sensitivity(dll,kernel,n,m)[ids]*mask
    scale_y=np.maximum(np.sqrt(np.mean(obs**2,axis=1,keepdims=True)),1e-10)
    coords=np.indices(shape).reshape(len(shape),-1)/np.maximum(1,np.array(shape)[:,None]-1)*2-1
    rng=np.random.default_rng(20261221)
    def feature(y):
        u=y/scale_y
        b=np.einsum("bcn,cnm->bcm",u,G,optimize=True)
        b/=np.sqrt((G**2).sum(1)+1e-28)
        if plan.get("norm")=="minmax":
            b=(b-b.min(-1,keepdims=True))/np.maximum(np.ptp(b,axis=-1,keepdims=True),1e-10)*2-1
        elif plan.get("norm")=="symlog":
            b=np.sign(b)*np.log1p(abs(b))
        else:
            b=(b-b.mean(-1,keepdims=True))/np.maximum(b.std(-1,keepdims=True),1e-10)
        constant=np.concatenate((coords, np.sin(np.pi*coords),mask[None]),0)
        if plan.get("prior"):constant=np.concatenate((constant,(prior-center)/scale),0)
        return np.concatenate((b,np.repeat(constant[None],len(b),0)),1).reshape(len(y),-1,*shape).astype("float32")
    real=feature(obs[None])
    meta=dict(cfg=cfg,geometry=hashlib.sha256(kernel.tobytes()+mask.tobytes()).hexdigest(),
              priorHash=hashlib.sha256(prior.tobytes()).hexdigest() if plan.get("prior") else None,normalization=plan["norm"],scale=scale_y.tolist(),coordinates="N,E,z-up",field=job["field"],
              units=job["units"],crs=job["crs"],maskHash=hashlib.sha256(mask.tobytes()).hexdigest())
    def model_values(x):
        return (x.reshape(len(ids),m)*scale+center)*mask
    uncertainty=None
    history=[]
    previews={}
    meta["architecture"]=[{k:v for k,v in node.items() if k in ("kind","linear","branch","width","drop","kernel","inputs","id")} for node in plan["nodes"]]
    # Node identifiers and positions are local to a canvas.
    indices={node["id"]:i for i,node in enumerate(plan["nodes"])}
    for node in meta["architecture"]:
        del node["id"]
        node["inputs"]=[indices[k] for k in node["inputs"]]
    root_model=root/"network.onnx"
    if job["action"]=="onnx":
        import onnxruntime as ort
        session=ort.InferenceSession(str(root_model),providers=["CPUExecutionProvider"])
        manifest=json.loads(session.get_modelmeta().custom_metadata_map["geomodel"])
        if manifest!=meta:
            raise ValueError("ONNX 工区几何、物性、坐标或归一化与当前方案不同，请核对模型")
        prediction=model_values(session.run(None,{session.get_inputs()[0].name:real})[0])
        epoch=0
    else:
        import torch
        torch.manual_seed(2718)
        torch.set_num_threads(min(6,os.cpu_count() or 1))
        device=torch.device("cuda" if torch.cuda.is_available() else "cpu")
        def tensor(x):
            return torch.as_tensor(x,device=device,dtype=torch.float32)
        net=network(plan,len(shape),real.shape[1],len(ids)).to(device)
        params=sum(p.numel() for p in net.parameters())
        emit("status",text=f"{device}　{params} 个参数　生成样本")
        opt=torch.optim.AdamW(net.parameters(),lr=plan["lr"])
        checkpoint=root/"weights.pt"
        epoch=0
        if job["action"] in ("resume","infer","tune","export"):
            state=torch.load(checkpoint,weights_only=True,map_location=device)
            if job["action"]!="tune" and state["meta"]!=meta:
                raise ValueError("检查点与当前数据不一致")
            if state["meta"]["architecture"]!=meta["architecture"]:
                raise ValueError("网络结构与检查点不一致，请恢复原结构")
            if state["meta"]["units"]!=meta["units"]:
                raise ValueError("迁移前请匹配输入通道和物性单位")
            net.load_state_dict(state["model"])
            if job["action"]=="resume":
                opt.load_state_dict(state["optimizer"])
            epoch=state["epoch"]
            if job["action"]!="tune":history=state.get("history",[])
            if job["action"]=="resume" and "rng" in state:
                torch.set_rng_state(state["rng"].cpu())
                if device.type=="cuda" and "cuda_rng" in state:torch.cuda.set_rng_state(state["cuda_rng"].cpu())
        size=0 if job["action"] in ("infer","export") else int(plan["samples"])
        # Hold out bodies centred in the rightmost third of the line.
        train=int(size*.75)
        y=np.empty((size,len(ids),m),np.float32)
        for i in range(size):
            targets=np.zeros((len(ids),m))
            for _ in range(2):
                c=rng.uniform(-.8,.8,(len(shape),1))
                c[-1]=rng.uniform(-.85,.1) if i<train else rng.uniform(.35,.85)
                r=rng.uniform(.12,.42,(len(shape),1))
                targets+=rng.uniform(-.9,.9,(len(ids),1))*np.exp(-.5*(((coords-c)/r)**2).sum(0))
            y[i]=np.clip(targets,-1,1)*mask
        synthetic=np.einsum("bcm,cnm->bcn",y*scale+center,G,optimize=True)
        synthetic+=rng.normal(size=synthetic.shape)*synthetic.std(-1,keepdims=True)*plan["noise"]
        if job["action"]=="samples":
            with (root/"samples.gmdata").open("wb") as f:
                np.savez_compressed(f,observations=synthetic,models=(y*scale+center)*mask,air=1-mask,
                                    stations=kernel[52:].reshape(-1,3),split=train,meta=json.dumps(meta))
            emit("samples",size=size);return
        if size:x=tensor(feature(synthetic));y=tensor(y)
        real_t=tensor(real)
        matrices=tensor(G);active=tensor(mask)
        epochs=5 if job["action"]=="trial" else 0 if job["action"] in ("infer","export") else int(plan["epochs"])
        physics_only=plan.get("pinn") or job["action"]=="tune"
        if physics_only and plan["physics"]<=0:raise ValueError("无标签反演需要正物理权重")
        for it in range(epochs):
            net.train()
            opt.zero_grad()
            batch=torch.randint(train,(min(train,8),),device=device)
            model=net(real_t).reshape(len(ids),m)
            result=(model*tensor(scale)+tensor(center))*active
            forward=torch.einsum("cm,cnm->cn",result.float(),matrices)
            physics=(((forward-tensor(obs))/tensor(scale_y))**2).mean()
            data=((net(x[batch]).flatten(2)*active-y[batch])**2).mean() if not physics_only else physics*0
            volume=(model*active).reshape(len(ids),*shape)
            grads=torch.gradient(volume,dim=tuple(range(1,len(shape)+1)))
            smooth=sum(v.square().mean() for v in grads)
            cross=sum((a[0]*b[1]-a[1]*b[0]).square().mean() for i,a in enumerate(grads) for b in grads[i+1:]) if len(ids)==2 else smooth*0
            loss=data+physics*plan["physics"]+smooth*plan["smooth"]+cross*plan["cross"]
            if not torch.isfinite(loss):raise ValueError("损失发散，请降低学习率")
            loss.backward()
            torch.nn.utils.clip_grad_norm_(net.parameters(),1.)
            opt.step();epoch+=1
            net.eval()
            with torch.no_grad():
                val=((net(x[train:train+8]).flatten(2)*active-y[train:train+8])**2).mean()
            history.append(loss.item())
            emit("epoch",epoch=epoch,loss=loss.item(),data=data.item(),physics=physics.item(),smooth=smooth.item(),
                 cross=cross.item(),val=val.item(),memory=torch.cuda.max_memory_allocated()/1048576 if device.type=="cuda" else 0)
        if epochs:
            torch.save(dict(model=net.state_dict(),optimizer=opt.state_dict(),epoch=epoch,meta=meta,history=history,rng=torch.get_rng_state(),
                            **({"cuda_rng":torch.cuda.get_rng_state()} if device.type=="cuda" else {})),root/"pending.pt")
            (root/"pending.pt").replace(checkpoint)
        net.eval()
        with torch.no_grad():
            net.capture=previews
            prediction=model_values(net(real_t).cpu().numpy())
            net.capture=None
            if plan["mc"]>1:
                net.train()
                draws=np.stack([model_values(net(real_t).cpu().numpy()) for _ in range(int(plan["mc"]))])
                uncertainty=draws.std(0)
                net.eval()
        if job["action"]=="export":
            import onnx
            torch.onnx.export(net,real_t,str(root_model),opset_version=17,dynamo=False,input_names=["features"],output_names=["properties"])
            model=onnx.load(root_model)
            onnx.helper.set_model_props(model,{"geomodel":json.dumps(meta)})
            onnx.checker.check_model(model)
            onnx.save(model,root_model)
    predicted=np.einsum("cm,cnm->cn",prediction,G)
    error=np.sqrt(((predicted-obs)**2).mean(1))
    if not np.isfinite(error).all():raise ValueError("预测出现无效值")
    blocks=[prediction.flatten(),predicted.flatten()]
    if uncertainty is not None:blocks.append(uncertainty.flatten())
    with_batch=[]
    for sample in extra:
        with torch.no_grad():
            model=model_values(net(tensor(feature(sample[None]))).cpu().numpy())
        response=np.einsum("cm,cnm->cn",model,G)
        if not np.isfinite(response).all():raise ValueError("批量预测异常")
        blocks.extend((model.flatten(),response.flatten()))
        with_batch.append(np.sqrt(((response-sample)**2).mean(1)).tolist())
    slices={}
    offset=sum(map(len,blocks))
    for key,value in previews.items():
        slices[key]=[offset,*value.shape]
        blocks.append(value.ravel())
        offset+=value.size
    np.concatenate(blocks).astype("<f8").tofile(root/"result.bin")
    emit("done",batch=with_batch,epoch=epoch,slices=slices,history=history[-5000:],seconds=time.monotonic()-start,errors=error.tolist(),uncertainty=uncertainty is not None)


if __name__=="__main__":
    try:
        if len(sys.argv)>3:sys.path.append(sys.argv[3])
        directory=Path(sys.argv[1])
        run(json.loads(sys.stdin.readline()),directory,Path(sys.argv[2]))
    except FileNotFoundError:
        emit("error",message="未找到检查点或模型，请先训练或导入模型")
        sys.exit(1)
    except ModuleNotFoundError as exc:
        emit("error",message="当前 Python 环境缺少依赖 "+str(exc.name)+"，请查看 README")
        sys.exit(1)
    except Exception as exc:
        emit("error",message=str(exc)[:380])
        sys.exit(1)
