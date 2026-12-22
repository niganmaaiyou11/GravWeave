using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Text;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

partial class Desktop {
    Form learning;
    WebView2 studio;
    Process trainer;
    string learningRoot {get{return Path.Combine(Environment.GetEnvironmentVariable("GM_TMP")==Application.StartupPath?Application.StartupPath:home,"Learning");}}
    void LearningPost(object data){
        if(studio!=null&&!studio.IsDisposed&&studio.CoreWebView2!=null)
            studio.CoreWebView2.PostWebMessageAsJson(json.Serialize(data));
    }
    void CancelTrainer(){
        try{if(trainer!=null&&!trainer.HasExited)trainer.Kill();}
        catch(InvalidOperationException){}
        catch(System.ComponentModel.Win32Exception ex){Debug.WriteLine(ex.Message);}
    }
    async Task OpenLearning(){
        if(learning!=null){learning.WindowState=FormWindowState.Normal;learning.Activate();return;}
        var win=learning=new Form{Text="深度学习反演　GravWeave beta v0.1",Icon=Icon,Width=1440,Height=920,
            MinimumSize=new System.Drawing.Size(980,650),StartPosition=FormStartPosition.CenterParent};
        var view=studio=new WebView2{Dock=DockStyle.Fill};
        win.Controls.Add(view);
        win.FormClosed+=(s,e)=>{CancelTrainer();studio=null;learning=null;};
        win.Show(this);
        var env=browser.CoreWebView2.Environment;
        try{
            await view.EnsureCoreWebView2Async(env);
            if(view!=studio)return;
            var core=view.CoreWebView2;
            core.Settings.AreDevToolsEnabled=false;
            core.Settings.AreHostObjectsAllowed=false;
            core.Settings.IsStatusBarEnabled=false;
            core.NavigationStarting+=(s,a)=>a.Cancel=a.Uri!=Origin+"dl.html";
            core.NewWindowRequested+=(s,a)=>a.Handled=true;
            core.AddWebResourceRequestedFilter("*",CoreWebView2WebResourceContext.All);
            core.WebResourceRequested+=(s,a)=>{
                string url=a.Request.Uri;
                string key=url.StartsWith(Origin,StringComparison.Ordinal)?url.Substring(Origin.Length):"";
                string type=key=="dl.html"?"text/html":key=="dl.js"?"text/javascript":key=="dl.css"?"text/css":null;
                a.Response=type==null?env.CreateWebResourceResponse(null,404,"Not Found",""):
                    env.CreateWebResourceResponse(new MemoryStream(Program.Resource(key)),200,"OK","Content-Type: "+type+"; charset=utf-8\r\nCache-Control: no-store");
            };
            core.WebMessageReceived+=(s,a)=>{
                if(a.Source!=Origin+"dl.html")return;
                var raw=a.WebMessageAsJson;
                BeginInvoke((Action)(()=>{if(studio==view)LearningCommand(raw);}));
            };
            core.Navigate(Origin+"dl.html");
        }catch{if(!win.IsDisposed)win.Close();throw;}
    }
    string LearningDir(string id){
        Guid guid;
        if(!Guid.TryParseExact(id,"D",out guid))throw new IOException("方案编号无效");
        return Directory.CreateDirectory(Path.Combine(learningRoot,guid.ToString("D"))).FullName;
    }
    void LearningCommand(string raw){
        try{
            if(raw.Length>1048576)throw new IOException("方案过大");
            var msg=json.Deserialize<Dictionary<string,object>>(raw);
            var type=(string)msg["type"];
            if(type=="cancel"){CancelTrainer();return;}
            if(trainer!=null)throw new IOException("请等待当前任务结束");
            if(type=="load"||type=="import"){
                using(var d=new OpenFileDialog{Filter=type=="load"?"网络方案|*.gmnet.json":"可信模型|*.onnx",Title="仅打开可信来源文件"}){
                    if(d.ShowDialog(learning)!=DialogResult.OK)return;
                    if(new FileInfo(d.FileName).Length>(type=="load"?1048576:134217728))throw new IOException("文件超过容量限制");
                    if(type=="load")LearningPost(new { @event="load",plan=json.DeserializeObject(File.ReadAllText(d.FileName))});
                    else{
                        File.Copy(d.FileName,Path.Combine(LearningDir((string)msg["slot"]),"network.onnx"),true);
                        LearningPost(new { @event="status",text="已导入，点击 ONNX 推理核对工区"});
                    }
                }
            }else if(type=="save"){
                string name=(string)msg["name"];
                if(name!="model_train.py"&&name!="network.onnx"&&name!="samples.gmdata"&&name!="plan.gmnet.json"&&name!="weights.pt")throw new IOException("导出格式无效");
                using(var d=new SaveFileDialog{FileName=name,Filter=name+"|*"+Path.GetExtension(name)}){
                    if(d.ShowDialog(learning)!=DialogResult.OK)return;
                    if(name=="plan.gmnet.json")WriteAtomic(d.FileName,Encoding.UTF8.GetBytes(json.Serialize(msg["plan"])));
                    else if(name=="model_train.py")WriteAtomic(d.FileName,Program.Resource("dl_engine.py"));
                    else File.Copy(Path.Combine(LearningDir((string)msg["slot"]),name),d.FileName,true);
                    LearningPost(new { @event="status",text="已保存 "+d.FileName});
                }
            }else if(type=="run"||type=="push"||type=="ready")
                browser.CoreWebView2.PostWebMessageAsJson(json.Serialize(new {dlRequest=msg}));
        }catch(Exception ex){LearningPost(new {@event="error",message=ex.Message});}
    }
    async Task LearningRun(Dictionary<string,object> msg){
        if(transfer==null||transferId!=Convert.ToInt32(msg["ticket"]))throw new IOException("快照传输已过期");
        var block=transfer;transfer=null;
        var view=studio;
        string job=(string)msg["name"];
        string dir;
        string python=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"Programs","Python","Python312","python.exe");
        using(block){
            if(trainer!=null||view==null)throw new IOException("工作台忙或已关闭");
            if(!File.Exists(python))throw new IOException("请安装当前用户版 Python 3.12，详见 README");
            dir=LearningDir((string)json.Deserialize<Dictionary<string,object>>(job)["slot"]);
            using(var file=File.Create(Path.Combine(dir,"input.bin")))using(var stream=block.OpenStream())stream.CopyTo(file);
        }
        WriteAtomic(Path.Combine(dir,"job.json"),Encoding.UTF8.GetBytes(job));
        WriteAtomic(Path.Combine(dir,"dl_engine.py"),Program.Resource("dl_engine.py"));
        WriteAtomic(Path.Combine(dir,"field.dll"),Program.Resource("field.dll"));
        var info=new ProcessStartInfo(python,"-I -u -X utf8 dl_engine.py . \""+Path.Combine(dir,"field.dll")+"\" \""+Path.Combine(Application.StartupPath,"python-packages")+"\""){
            WorkingDirectory=dir,UseShellExecute=false,CreateNoWindow=true,RedirectStandardInput=true,RedirectStandardOutput=true,RedirectStandardError=true,StandardOutputEncoding=Encoding.UTF8};
        using(var proc=new Process{StartInfo=info}){
            trainer=proc;
            try{
                proc.Start();
                var stderr=proc.StandardError.ReadToEndAsync();
                byte[] bytes=Encoding.UTF8.GetBytes(job+"\n");
                await proc.StandardInput.BaseStream.WriteAsync(bytes,0,bytes.Length);
                proc.StandardInput.Close();
                Dictionary<string,object> end=null;
                string line;
                while((line=await proc.StandardOutput.ReadLineAsync())!=null){
                    if(view!=studio)continue;
                    var evt=json.Deserialize<Dictionary<string,object>>(line);
                    var tag=(string)evt["event"];
                    if(tag=="done"||tag=="samples"||tag=="error")end=evt;
                    else LearningPost(evt);
                }
                string err=await stderr;
                await Task.Run(()=>proc.WaitForExit());
                if(view!=studio)return;
                if(end==null)throw new IOException(err.Contains("No module named")?"缺少 Python 依赖，请检查 NumPy 和 PyTorch 安装":"训练已停止或进程意外结束");
                if((string)end["event"]=="done"){
                    var core=browser.CoreWebView2;
                    using(var file=File.OpenRead(Path.Combine(dir,"result.bin")))
                    using(var result=core.Environment.CreateSharedBuffer((ulong)file.Length)){
                        using(var output=result.OpenStream())file.CopyTo(output);
                        end["ticket"]=msg["ticket"];
                        var extra=json.Serialize(new {dlOutput=end});
                        core.PostSharedBufferToScript(result,CoreWebView2SharedBufferAccess.ReadOnly,extra);
                        view.CoreWebView2.PostSharedBufferToScript(result,CoreWebView2SharedBufferAccess.ReadOnly,extra);
                    }
                }else LearningPost(end);
            }finally{CancelTrainer();trainer=null;}
        }
    }
}
