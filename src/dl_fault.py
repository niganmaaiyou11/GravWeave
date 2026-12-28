"""Independent two-class seismic segmentation using a user-selected 2D graph."""
import hashlib
import json
from pathlib import Path
import zipfile


def fault_loss(torch, logits, labels, mask, positive, mix):
    if logits.ndim != 4 or logits.shape[1] != 2 or labels.shape != mask.shape or labels.shape != logits[:, 0].shape:
        raise ValueError("断层标签、权重与网络的空间尺寸不一致")
    if not 0 <= mix <= 1 or not 0 < positive <= 1000:
        raise ValueError("权重或 Dice 比例超出范围")
    valid = mask > 0
    if not torch.isfinite(mask).all() or (mask < 0).any() or not valid.any():
        raise ValueError("掩膜必须非负，且至少有一个有效单元")
    if not ((labels[valid] == 0) | (labels[valid] == 1)).all():
        raise ValueError("有效标签只能取 0 或 1")
    safe = torch.where(valid, labels, 0).long()
    ce = torch.nn.functional.cross_entropy(logits, safe, reduction="none")
    weights = mask * torch.where(safe == 1, positive, 1.0)
    ce = (ce * weights).sum() / weights.sum()
    probability = logits.softmax(1)[:, 1]
    dice = 1 - (2 * (probability * safe * mask).sum() + 1e-6) / (((probability + safe) * mask).sum() + 1e-6)
    return (1 - mix) * ce + mix * dice, ce, dice


def fault_data(np, path, demo):
    if demo:
        y, x = np.mgrid[:64, :96]
        images, labels = [], []
        rng = np.random.default_rng(1024)
        for i in range(12):
            offset = x - (18 + i * 4 + (0.26 if i%2 else -0.26) * (y-32))
            phase = y + np.sin(x / 18) * 2 + (offset > 0) * (4 + i%4)
            images.append(np.sin(phase*.48) + .25*np.sin(phase*1.04) + rng.normal(0,.06,x.shape))
            labels.append(np.abs(offset) <= 1.4)
        x = np.asarray(images, dtype=np.float32)
        y = np.asarray(labels, dtype=np.float32)
        mask = np.ones_like(x)
    else:
        with zipfile.ZipFile(path) as z:
            names=[item.filename for item in z.infolist()]
            if (len(set(names)) != len(names) or not {"x.npy","y.npy"} <= set(names)
                    or set(names) - {"x.npy","y.npy","mask.npy"}
                    or sum(i.file_size for i in z.infolist())>96*1024*1024):
                raise ValueError("NPZ 必须包含 x、y，可选 mask，解压后最多 96 MiB")
        with np.load(path, allow_pickle=False) as parts:
            x, y = parts["x"], parts["y"]
            mask = parts["mask"] if "mask" in parts else np.ones_like(y)
        if any(a.dtype.kind not in "bufi" for a in (x,y,mask)):
            raise ValueError("请使用实数数组")

    if x.ndim == 2:
        raise ValueError("至少需要两幅独立剖面，形状为 [N,H,W]")
    if (x.ndim!=3 or x.shape!=y.shape or x.shape!=mask.shape or not 2<=len(x)<=512
            or min(x.shape[1:])<8 or max(x.shape[1:])>512 or x.size>4000000):
        raise ValueError("数组需同形 [N,H,W]，2–512 幅，每边 8–512，总单元最多 400 万")
    if not np.isfinite(x).all() or not np.isfinite(mask).all() or (mask<0).any() or (mask.sum((1,2))<=0).any():
        raise ValueError("振幅须有限，掩膜须非负且每幅至少一个有效单元")
    if not np.isin(y[mask>0],[0,1]).all():
        raise ValueError("掩膜内的断层标签应为 0 或 1")
    # Validate before narrowing. Rounding a non-binary label to 1 silently changes supervision.
    with np.errstate(over="ignore"):
        data = x.astype(np.float32, copy=False)
        weights = mask.astype(np.float32, copy=False)
    if not np.isfinite(data).all() or not np.isfinite(weights).all() or ((mask>0)&(weights==0)).any():
        raise ValueError("振幅或掩膜超出单精度范围")
    return data, np.where(mask>0, y, 0).astype(np.float32), weights


def run_fault(job, root, emit, network, make_optimizer):
    import numpy as np
    import torch
    cfg,plan=job["fault"],job["plan"]
    if (plan.get("volume") or plan.get("pinn") or plan.get("customLoss") or plan.get("heteroscedastic") or
            any(n.get("branch") or n["kind"]=="custom" for n in plan["nodes"])):
        raise ValueError("断层分类使用内置、单输入的二维网络")
    raw,y,mask=fault_data(np, root/"seismic.npz", cfg["demo"])
    n,h,w=raw.shape
    split=min(n-1,max(1,int(n*.8)))
    epochs=int(cfg["epochs"])
    if not 1<=epochs<=200 or not 1e-6<=plan["lr"]<=.1:
        raise ValueError("轮次或学习率超出限制")
    digest=hashlib.sha256()
    digest.update(str(raw.shape).encode())
    for arr in (raw,y,mask):
        digest.update(arr.tobytes())
    version=digest.hexdigest()
    emit("faultInput",fingerprint=version,shape=[n,h,w],split=split)
    mean,std=raw[:split].mean(dtype=np.float64),raw[:split].std(dtype=np.float64)
    if std<1e-9:
        raise ValueError("训练剖面振幅为常量")
    torch.manual_seed(2026)
    device=torch.device("cuda" if torch.cuda.is_available() else "cpu")
    torch.set_num_threads(min(4,torch.get_num_threads()))
    net=network(plan,2,1,2,raw_head=True).to(device)
    opt=make_optimizer(torch,net.parameters(),plan.get("optimizer","adamw"),plan["lr"])
    x=torch.as_tensor(((raw-mean)/std).astype(np.float32),device=device)[:,None]
    target=torch.as_tensor(y,device=device)
    weight=torch.as_tensor(mask,device=device)
    batch=max(1,min(4,65536//(h*w)))
    cancel=root/"cancel.flag"
    for epoch in range(epochs):
        net.train()
        totals = torch.zeros(3, dtype=torch.float64, device=device)
        for ids in torch.randperm(split).split(batch):
            if cancel.exists():
                emit("cancelled",message="已停止断层分割，未覆盖重磁检查点")
                return
            opt.zero_grad(set_to_none=True)
            logits=net(x[ids])
            loss,ce,dice=fault_loss(torch,logits,target[ids],weight[ids],cfg["positive"],cfg["mix"])
            if not torch.isfinite(loss):
                raise ValueError("分类损失溢出")
            loss.backward()
            opt.step()
            totals += torch.stack((loss, ce, dice)).detach().double() * len(ids)
        avg_loss, avg_ce, avg_dice = (totals / split).tolist()
        emit("faultEpoch",epoch=epoch+1,loss=avg_loss,ce=avg_ce,dice=avg_dice)
    net.eval()
    with torch.no_grad():
        probabilities=torch.cat([net(chunk).softmax(1)[:,1].cpu() for chunk in x[split:].split(batch)]).numpy()
    if not np.isfinite(probabilities).all():
        raise ValueError("断层概率溢出")
    valid=mask[split:]>0
    pred=(probabilities>=.5)&valid
    truth=(y[split:]==1)&valid
    union=(pred|truth).sum()
    score=float((pred&truth).sum()/union) if union else None
    result=root/"fault.npz"
    np.savez_compressed(result,probability=probabilities,mask=mask[split:],indices=np.arange(split,n),
                        fingerprint=version, iou=np.nan if score is None else score)
    step=max(1,(max(h,w)+159)//160)
    sample=probabilities[0,::step,::step]
    keep=valid[0,::step,::step]
    preview=np.where(keep,np.rint(sample*255),-1).astype(int)
    seismic=raw[split,::step,::step]
    magnitude=max(1e-12,float(abs(seismic).max()))
    amplitude=np.rint((seismic/magnitude+1)*127.5).astype(int)
    labels=np.where(keep,truth[0,::step,::step].astype(int),-1)
    emit("done",fault=True,epoch=epochs,device=str(device),iou=score,count=n-split,
         resultSha256=hashlib.sha256(result.read_bytes()).hexdigest(),
         amplitude=amplitude.flatten().tolist(),labels=labels.flatten().tolist(),
         width=preview.shape[1],height=preview.shape[0],preview=preview.flatten().tolist())
