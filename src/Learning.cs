using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Text;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

partial class Desktop {
    Form learning;
    WebView2 studio;
    Process trainer;
    bool stopRequested;
    async Task RequestTrainerStop(){
        var running=trainer;
        if(running==null||stopRequested)return;
        stopRequested=true;
        try{
            File.WriteAllText(Path.Combine(running.StartInfo.WorkingDirectory,"cancel.flag"),"1");
            LearningPost(new{@event="status",text="正在停止并保存检查点…"});
            await Task.Delay(8000);
        }catch(IOException){}catch(UnauthorizedAccessException){}
        if(trainer==running)CancelTrainer();
    }
    string learningRoot {get{return Path.Combine(Environment.GetEnvironmentVariable("GM_TMP")==Application.StartupPath?Application.StartupPath:home,"Learning");}}
    string learningSettingsPath {get{return Path.Combine(learningRoot,"settings.json");}}
    bool probing;
    string ReadConfiguredPython(){
        try{
            if(!File.Exists(learningSettingsPath))return null;
            var obj=json.Deserialize<Dictionary<string,object>>(File.ReadAllText(learningSettingsPath,Encoding.UTF8));
            if(obj!=null&&obj.ContainsKey("python")&&obj["python"]!=null){
                var val=Convert.ToString(obj["python"]).Trim();
                return val.Length>0?val:null;
            }
        }catch(Exception ex){Debug.WriteLine("Read learning settings: "+ex.Message);}
        return null;
    }
    void SaveConfiguredPython(string path){
        Directory.CreateDirectory(learningRoot);
        WriteAtomic(learningSettingsPath,Encoding.UTF8.GetBytes(json.Serialize(new{python=String.IsNullOrWhiteSpace(path)?null:Path.GetFullPath(path)})));
        if(settingsForm!=null)SettingsPost(new { @event="settings",settings=new {configuredPython=path??""} });
    }
    List<string> CondaCandidates(){
        var items=new List<string>();
        var registry=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile),".conda","environments.txt");
        try{
            if(!File.Exists(registry)||new FileInfo(registry).Length>131072)return items;
            foreach(var raw in File.ReadLines(registry)){
                var dir=raw.Trim();
                // Never probe registry entries automatically or accept network locations.
                if(dir.Length<3||!Char.IsLetter(dir[0])||dir[1]!=':'||(dir[2]!='\\'&&dir[2]!='/'))continue;
                var file=Path.GetFullPath(Path.Combine(dir,"python.exe"));
                if(File.Exists(file)&&!items.Contains(file))items.Add(file);
                if(items.Count>=64)break;
            }
        }catch(Exception ex){Debug.WriteLine("Conda environments: "+ex.Message);}
        return items;
    }
    string AutoDiscoverPython(){
        var local=Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
        foreach(var ver in new[]{"Python312","Python313","Python311","Python310"}){
            var candidate=Path.Combine(local,"Programs","Python",ver,"python.exe");
            if(File.Exists(candidate))return candidate;
        }
        var pathEnv=Environment.GetEnvironmentVariable("PATH")??"";
        foreach(var dir in pathEnv.Split(new[]{Path.PathSeparator},StringSplitOptions.RemoveEmptyEntries)){
            try{
                if(dir.IndexOf("WindowsApps",StringComparison.OrdinalIgnoreCase)>=0)continue;
                var candidate=Path.Combine(dir.Trim().Trim('"'),"python.exe");
                if(File.Exists(candidate))return candidate;
            }catch{}
        }
        return null;
    }
    Tuple<string,string,string> ResolvePython(){
        string custom=ReadConfiguredPython();
        if(!String.IsNullOrEmpty(custom)){
            if(File.Exists(custom))return Tuple.Create(custom,"custom",(string)null);
            string fallback=AutoDiscoverPython();
            return Tuple.Create(fallback,fallback==null?"missing":"auto-fallback",custom);
        }
        string found=AutoDiscoverPython();
        return Tuple.Create(found,found==null?"missing":"auto",(string)null);
    }
    async Task ProbeLearningEnv(){
        if(probing||studio==null)return;
        probing=true;
        var view=studio;
        try{
            LearningPost(new{@event="envList",choices=CondaCandidates()});
            var resolved=ResolvePython();
            string python=resolved.Item1,source=resolved.Item2,missing=resolved.Item3;
            if(String.IsNullOrEmpty(python)){
                LearningPost(new{@event="env",ok=false,source,configuredPython=missing,missingPython=missing,
                    diagnosis="missing-python",summary="未检测到可用 Python，请安装 Python 3.10+ 或点击「选择解释器…」指定虚拟环境"});
                return;
            }
            string probeDir=Directory.CreateDirectory(Path.Combine(learningRoot,"_probe")).FullName;
            WriteAtomic(Path.Combine(probeDir,"dl_engine.py"),Program.Resource("dl_engine.py"));
            string pkgs=Path.Combine(Application.StartupPath,"python-packages");
            var info=new ProcessStartInfo(python,"-I -u -X utf8 dl_engine.py --probe \""+pkgs+"\""){
                WorkingDirectory=probeDir,UseShellExecute=false,CreateNoWindow=true,RedirectStandardOutput=true,RedirectStandardError=true,StandardOutputEncoding=Encoding.UTF8};
            using(var proc=new Process{StartInfo=info}){
                proc.Start();
                var stdoutTask=proc.StandardOutput.ReadToEndAsync();
                var stderrTask=proc.StandardError.ReadToEndAsync();
                bool finished=await Task.Run(()=>proc.WaitForExit(45000));
                if(!finished){try{proc.Kill();}catch{}throw new IOException("环境检测超时（>45s）");}
                string stdout=await stdoutTask;
                string stderr=await stderrTask;
                if(view!=studio)return;
                Dictionary<string,object> payload=null;
                foreach(var line in stdout.Split(new[]{'\r','\n'},StringSplitOptions.RemoveEmptyEntries)){
                    if(line.Length>0&&line[0]=='{'){
                        try{
                            var parsed=json.Deserialize<Dictionary<string,object>>(line);
                            if(parsed!=null&&parsed.ContainsKey("event")&&(string)parsed["event"]=="env")payload=parsed;
                        }catch{}
                    }
                }
                if(payload==null)throw new IOException("无法读取检测输出"+(String.IsNullOrWhiteSpace(stderr)?"":"："+stderr.Trim()));
                payload["source"]=source;
                payload["configuredPython"]=source=="custom"?python:missing;
                payload["missingPython"]=missing;
                if(source=="auto-fallback")payload["summary"]="自定义解释器不存在（已回退自动发现）："+Convert.ToString(payload["summary"]);
                LearningPost(payload);
            }
        }catch(Exception ex){
            if(view==studio)LearningPost(new{@event="env",ok=false,diagnosis="probe-failed",summary="环境检测失败："+ex.Message});
        }finally{probing=false;}
    }
    void LearningPost(object data){
        if(studio!=null&&!studio.IsDisposed&&studio.CoreWebView2!=null)
            studio.CoreWebView2.PostWebMessageAsJson(json.Serialize(data));
    }
    void CancelTrainer(){
        try{if(trainer!=null&&!trainer.HasExited)trainer.Kill();}
        catch(InvalidOperationException){}
        catch(System.ComponentModel.Win32Exception ex){Debug.WriteLine(ex.Message);}
    }
    [System.Runtime.InteropServices.DllImport("user32.dll")]
    static extern IntPtr WindowFromPoint(System.Drawing.Point point);
    [System.Runtime.InteropServices.DllImport("user32.dll")]
    static extern bool IsChild(IntPtr parent,IntPtr child);
    void RouteModuleDrop(Dictionary<string,object> msg){
        Form form;
        if(studio==null||!learningPanels.TryGetValue("library",out form)||!form.Visible)return;
        var src=form.Controls[0];
        var screen=src.PointToScreen(new System.Drawing.Point(
            Convert.ToInt32(Convert.ToDouble(msg["x"])*src.ClientSize.Width),
            Convert.ToInt32(Convert.ToDouble(msg["y"])*src.ClientSize.Height)));
        var point=studio.PointToClient(screen);
        var hit=WindowFromPoint(screen);
        bool valid=studio.ClientRectangle.Contains(point)&&(hit==studio.Handle||IsChild(studio.Handle,hit));
        LearningPost(new{@event="moduleDrop",key=msg["key"],valid,
            x=valid?(double)point.X/studio.ClientSize.Width:0,y=valid?(double)point.Y/studio.ClientSize.Height:0});
    }
    readonly Dictionary<string,Form> learningPanels=new Dictionary<string,Form>();
    void ShowLearningPanel(string role){
        Form panel;
        if(!learningPanels.TryGetValue(role,out panel)||panel.IsDisposed)return;
        panel.Show();
        if(panel.WindowState==FormWindowState.Minimized)panel.WindowState=FormWindowState.Normal;
        panel.Activate();
    }
    async void CreateLearningPanel(WebView2 owner, CoreWebView2NewWindowRequestedEventArgs request){
        request.Handled=true;
        string prefix=Origin+"dl-panel.html?";
        if(owner!=studio||!request.Uri.StartsWith(prefix,StringComparison.Ordinal))return;
        string role=request.Uri.Substring(prefix.Length);
        int index=Array.IndexOf(new[]{"library","properties","training","results"},role);
        if(index<0)return;
        if(learningPanels.ContainsKey(role)){ShowLearningPanel(role);return;}
        var defer=request.GetDeferral();
        var form=new Form{Icon=Icon,Text=(uiEnglish?new[]{"Modules","Properties","Training","Results"}:new[]{"模块库","属性","训练详情","结果分析"})[index]+"   /   GravWeave",
            Width=index<2?460:920,Height=680,MinimumSize=new System.Drawing.Size(340,380),StartPosition=FormStartPosition.CenterParent};
        learningPanels[role]=form;
        try{
            var pane=new WebView2{Dock=DockStyle.Fill,DefaultBackgroundColor=PreferenceColor};
            form.Controls.Add(pane);
            form.FormClosing+=(s,a)=>{if(a.CloseReason==CloseReason.UserClosing&&owner==studio){a.Cancel=true;form.Hide();}};
            form.FormClosed+=(s,a)=>learningPanels.Remove(role);
            RememberWindow(form,"learning-"+role);
            form.Show(learning);
            var env=owner.CoreWebView2.Environment;
            await pane.EnsureCoreWebView2Async(env);
            if(owner!=studio||pane.IsDisposed){form.Dispose();return;}
            var core=pane.CoreWebView2;
            core.Settings.AreHostObjectsAllowed=false;
            core.Settings.IsWebMessageEnabled=false;
            core.Settings.AreDevToolsEnabled=false;
            core.Settings.IsStatusBarEnabled=false;
            core.NewWindowRequested+=(s,a)=>a.Handled=true;
            core.NavigationStarting+=(s,a)=>a.Cancel=a.Uri!=prefix+role;
            core.AddWebResourceRequestedFilter("*",CoreWebView2WebResourceContext.All);
            core.WebResourceRequested+=(s,a)=>{
                string key=a.Request.Uri==prefix+role?"dl-panel.html":a.Request.Uri==Origin+"ui-theme.css"?"ui-theme.css":a.Request.Uri==Origin+"dl.css"?"dl.css":a.Request.Uri==Origin+"dl-panel.js"?"dl-panel.js":null;
                string mime=(key=="dl.css"||key=="ui-theme.css")?"text/css":key=="dl-panel.js"?"text/javascript":"text/html";
                a.Response=key==null?env.CreateWebResourceResponse(null,404,"Not Found",""):
                    env.CreateWebResourceResponse(new MemoryStream(DesktopResource(key)),200,"OK","Content-Type: "+mime+"; charset=utf-8\r\nCache-Control: no-store");
            };
            request.NewWindow=core;
        }catch(Exception ex){
            learningPanels.Remove(role);form.Dispose();
            if(owner==studio)LearningPost(new{@event="status",text="无法打开窗口 "+ex.Message});
        }finally{defer.Complete();}
    }
    async Task OpenLearning(){
        if(learning!=null){if(learning.WindowState==FormWindowState.Minimized)learning.WindowState=FormWindowState.Normal;learning.Activate();return;}
        System.Drawing.Rectangle work = Screen.FromControl(this).WorkingArea;
        double scale;
        using (var g = System.Drawing.Graphics.FromHwnd(IntPtr.Zero)) scale = g.DpiX / 96.0;
        var win=learning=new Form{
            Text=uiEnglish?"Deep Learning Inversion　GravWeave beta v0.3.0":"深度学习反演　GravWeave beta v0.3.0",
            Icon=Icon,
            AutoScaleMode=AutoScaleMode.None,
            Width=Math.Min((int)(1440*scale),work.Width-(int)(40*scale)),
            Height=Math.Min((int)(920*scale),work.Height-(int)(40*scale)),
            MinimumSize=new System.Drawing.Size(Math.Min((int)(960*scale),work.Width),Math.Min((int)(640*scale),work.Height)),
            StartPosition=FormStartPosition.CenterParent
        };
        var view=studio=new WebView2{Dock=DockStyle.Fill,DefaultBackgroundColor=PreferenceColor};
        win.Controls.Add(view);
        win.FormClosing+=(s,a)=>{
            if(trainer==null||a.CloseReason!=CloseReason.UserClosing)return;
            a.Cancel=true;
            if(!stopRequested&&MessageBox.Show(win,"训练正在运行。停止并尝试保存检查点？选择否可返回训练。","GravWeave",MessageBoxButtons.YesNo,MessageBoxIcon.Question,MessageBoxDefaultButton.Button2)==DialogResult.Yes){
                var pending=RequestTrainerStop();
            }
        };
        win.FormClosed+=(s,e)=>{CancelTrainer();studio=null;ClearLearningPlugins();learning=null;foreach(var panel in new List<Form>(learningPanels.Values))panel.Close();learningPanels.Clear();};
        RememberWindow(win,"learning");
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
            core.NewWindowRequested+=(s,a)=>CreateLearningPanel(view,a);
            core.AddWebResourceRequestedFilter("*",CoreWebView2WebResourceContext.All);
            core.WebResourceRequested+=(s,a)=>{
                string url=a.Request.Uri;
                string key=url.StartsWith(Origin,StringComparison.Ordinal)?url.Substring(Origin.Length):"";
                string type=key=="dl.html"?"text/html":(key=="dl.js"||key=="dl-tools.js"||key=="dl-session.js"||key=="dl-modules.js"||key=="work-notice.js"||key=="i18n.js")?"text/javascript":(key=="dl.css"||key=="ui-theme.css")?"text/css":null;
                a.Response=type==null?env.CreateWebResourceResponse(null,404,"Not Found",""):
                    env.CreateWebResourceResponse(new MemoryStream(DesktopResource(key)),200,"OK","Content-Type: "+type+"; charset=utf-8\r\nCache-Control: no-store");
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
    string HistoryDirectory(){
        return Directory.CreateDirectory(Path.Combine(learningRoot,"Runs")).FullName;
    }
    void LearningHistory(string type, Dictionary<string,object> msg){
        try{
            if(type=="recordRun"){
                var record=(Dictionary<string,object>)msg["record"];
                Guid id;
                if(!Guid.TryParseExact((string)record["id"],"D",out id))throw new IOException("运行编号无效");
                var path=Path.Combine(HistoryDirectory(),id.ToString("D")+".json");
                if(File.Exists(path))throw new IOException("运行记录已存在");
                WriteAtomic(path,Encoding.UTF8.GetBytes(json.Serialize(record)));
            }else if(type=="importRun"){
                using(var file=new OpenFileDialog{Filter="GravWeave 运行记录|*.json"}){
                    if(file.ShowDialog(learning)!=DialogResult.OK)return;
                    if(new FileInfo(file.FileName).Length>1048576)throw new IOException("运行记录超过 1 MiB");
                    LearningPost(new{@event="historyRecord",external=true,record=json.DeserializeObject(File.ReadAllText(file.FileName))});
                }
            }else{
                var files=new DirectoryInfo(HistoryDirectory()).GetFiles("*.json");
                Array.Sort(files,(a,b)=>b.LastWriteTimeUtc.CompareTo(a.LastWriteTimeUtc));
                int count=Math.Min(60,files.Length),invalid=0;
                for(int i=count-1;i>=0;i--){
                    try{
                        if(files[i].Length>1048576)throw new IOException();
                        var record=json.Deserialize<Dictionary<string,object>>(File.ReadAllText(files[i].FullName));
                        if((string)record["id"]!=Path.GetFileNameWithoutExtension(files[i].Name))throw new IOException();
                        LearningPost(new{@event="historyRecord",record});
                    }catch(Exception){invalid++;}
                }
                if(invalid>0)LearningPost(new{@event="historyWarning",text="未读取的损坏记录 "+invalid});
            }
        }catch(Exception e){LearningPost(new{@event="historyWarning",text="运行记录读写失败 "+e.Message});}
    }
    async void LearningCommand(string raw){
        try{
            if(raw.Length>1048576)throw new IOException("方案过大");
            var msg=json.Deserialize<Dictionary<string,object>>(raw);
            var type=(string)msg["type"];
            if(type=="focusCommands"){FocusCommands();return;}
            if(type=="moduleDrop"){RouteModuleDrop(msg);return;}
            if(type=="pluginExample"){
                string example=(string)msg["role"]=="layerExample"?"example_layer.py":"example_loss.py";
                using(var dest=new SaveFileDialog{FileName=example,Filter="Python|*.py"}){
                    if(dest.ShowDialog(learning)==DialogResult.OK){
                        WriteAtomic(dest.FileName,Program.Resource(example));
                        string manifest=Path.ChangeExtension(dest.FileName,".gmmodule.json");
                        if(Path.GetFileName(dest.FileName)==example&&(!File.Exists(manifest)||MessageBox.Show(learning,
                            "同时覆盖配套清单？\n"+manifest,"GravWeave",MessageBoxButtons.YesNo,MessageBoxIcon.Question,MessageBoxDefaultButton.Button2)==DialogResult.Yes)){
                            WriteAtomic(manifest,Program.Resource(Path.ChangeExtension(example,".gmmodule.json")));
                            LearningPost(new{@event="status",text="已写出源码与清单 "+manifest});
                        }else LearningPost(new{@event="status",text="已写出单文件模板 "+dest.FileName});
                    }
                }
                return;
            }
            if(type=="recordRun"||type=="importRun"){LearningHistory(type,msg);return;}
            if(type=="pluginReset"){ClearLearningPlugins();return;}
            if(type=="pluginReview"){
                try{await ReviewLearningPlugin((string)msg["role"]);}
                catch(Exception e){LearningPost(new{@event="status",text=e.Message});}
                return;
            }
            if(type=="panel"){ShowLearningPanel((string)msg["role"]);return;}
            if(type=="cancel"){
                if(trainer==null)browser.CoreWebView2.PostWebMessageAsJson(json.Serialize(new{dlRequest=new{type="cancelSnapshot"}}));
                else {var pending=RequestTrainerStop();}
                return;
            }
            if(type=="envProbe"){var _=ProbeLearningEnv();return;}
            if(type=="envConda"||type=="envReset"||type=="envPick"){
                if(probing||trainer!=null){LearningPost(new{@event="status",text="请等待当前任务结束"});return;}
            }
            if(type=="envConda"){
                var selectedPath=(string)msg["path"];
                if(!CondaCandidates().Contains(selectedPath))throw new IOException("未找到此 Conda 解释器，请重新检测");
                SaveConfiguredPython(selectedPath);
                var _=ProbeLearningEnv();return;
            }
            if(type=="envReset"){
                if(trainer!=null)throw new IOException("请等待当前任务结束");
                SaveConfiguredPython(null);
                var _=ProbeLearningEnv();return;
            }
            if(type=="envPick"){
                if(trainer!=null)throw new IOException("请等待当前任务结束");
                using(var d=new OpenFileDialog{Filter="Python 解释器|python*.exe|可执行文件|*.exe",Title="选择 Python 解释器（支持虚拟环境）"}){
                    if(d.ShowDialog(learning)!=DialogResult.OK)return;
                    SaveConfiguredPython(d.FileName);
                    var _=ProbeLearningEnv();return;
                }
            }
            if(type=="historyCsv"){
                var csv=(string)msg["csv"];
                if(csv.Length>32*1024*1024||!csv.StartsWith("epoch,loss,")||csv.Any(c=>!(Char.IsLetterOrDigit(c)||",._+-\r\n".Contains(c))))
                    throw new IOException("训练曲线数据无效");
                using(var d=new SaveFileDialog{FileName="training-steps.csv",Filter="CSV|*.csv"}){
                    if(d.ShowDialog(learning)!=DialogResult.OK)return;
                    if(!Path.GetExtension(d.FileName).Equals(".csv",StringComparison.OrdinalIgnoreCase))throw new IOException("请选择 CSV 文件");
                    WriteAtomic(d.FileName,Encoding.UTF8.GetBytes(csv));
                    LearningPost(new { @event="status",text="已保存训练原值 CSV" });
                }
                return;
            }
            if(trainer!=null)throw new IOException("请等待当前任务结束");
            if(type=="saveRun"){
                using(var d=new SaveFileDialog{FileName="training-run.json",Filter="JSON|*.json"}){
                    if(d.ShowDialog(learning)==DialogResult.OK)WriteAtomic(d.FileName,Encoding.UTF8.GetBytes(json.Serialize(msg["record"])));
                }
                return;
            }
            if(type=="loadModule"||type=="saveModule"){
                using(FileDialog d=type=="loadModule"?(FileDialog)new OpenFileDialog():new SaveFileDialog{FileName="module.gmmodule.json"}){
                    d.Filter="GravWeave 子图|*.gmmodule.json";
                    if(d.ShowDialog(learning)!=DialogResult.OK)return;
                    if(type=="loadModule"){
                        if(new FileInfo(d.FileName).Length>524288)throw new IOException("子图文件超过 512 KiB");
                        LearningPost(new{@event="module",doc=json.DeserializeObject(File.ReadAllText(d.FileName))});
                    }else{
                        var data=Encoding.UTF8.GetBytes(json.Serialize(msg["doc"]));
                        if(data.Length>524288)throw new IOException("子图文件超过 512 KiB");
                        WriteAtomic(d.FileName,data);
                        LearningPost(new{@event="status",text="已导出 "+d.FileName});
                    }
                }
                return;
            }
            if(type=="fault"){
                if(trainer!=null||studio==null)throw new IOException("工作台忙或已关闭");
                var py=ResolvePython().Item1;
                if(String.IsNullOrEmpty(py)||!File.Exists(py))throw new IOException("未检测到可用 Python，请在「环境」中选择解释器或恢复自动发现");
                var cfg=(Dictionary<string,object>)msg["fault"];
                string folder=LearningDir((string)msg["slot"]);
                if(!(bool)cfg["demo"]){
                    using(var picker=new OpenFileDialog{Filter="Numpy 数据集|*.npz",Title="选择含 x、y 和可选 mask 的标注剖面"}){
                        if(picker.ShowDialog(learning)!=DialogResult.OK){
                            LearningPost(new{@event="cancelled",message="已取消导入断层标签"});return;
                        }
                        if(new FileInfo(picker.FileName).Length>64*1024*1024)throw new IOException("NPZ 文件上限为 64 MiB");
                        File.Copy(picker.FileName,Path.Combine(folder,"seismic.npz"),false);
                    }
                }
                string job=json.Serialize(new{action="fault",plan=msg["plan"],fault=cfg});
                await RunLearningProcess(folder,job,py,null);
                return;
            }
            if(type=="multiSurvey"){
                var action=(string)msg["task"];
                if(action!="hetero_batch"&&action!="generalize")throw new IOException("多工区任务无效");
                var dir=LearningDir((string)msg["slot"]);
                if(!File.Exists(Path.Combine(dir,"weights.pt")))throw new IOException("请先在当前方案中训练并保存权重");
                using(var d=new OpenFileDialog{Filter="多工区清单|*.json",Title="导入多工区清单和同目录下的 BIN 快照"}){
                    if(d.ShowDialog(learning)!=DialogResult.OK){LearningPost(new{@event="cancelled",message="已取消导入"});return;}
                    if(new FileInfo(d.FileName).Length>4194304)throw new IOException("工区清单不能超过 4 MiB");
                    var manifest=json.Deserialize<Dictionary<string,object>>(File.ReadAllText(d.FileName,Encoding.UTF8));
                    if(manifest==null||!manifest.ContainsKey("surveys"))throw new IOException("清单缺少 surveys 数组");
                    var job=json.Serialize(new{action,plan=msg["plan"],surveys=manifest["surveys"],surveyRoot=Path.GetDirectoryName(d.FileName)});
                    await RunLearningProcess(dir,job,ResolvePython().Item1,null);
                }
                return;
            }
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
                if(name!="fault.npz"&&name!="input.bin"&&name!="job.json"&&name!="model_train.py"&&name!="network.onnx"&&name!="samples.gmdata"&&name!="plan.gmnet.json"&&name!="weights.pt"&&name!="calibration.json"&&name!="model_meta.json"&&name!="generalization.json"&&name!="hetero_report.json")throw new IOException("导出格式无效");
                using(var d=new SaveFileDialog{FileName=name,Filter=name+"|*"+Path.GetExtension(name)}){
                    if(d.ShowDialog(learning)!=DialogResult.OK)return;
                    if(name=="plan.gmnet.json")WriteAtomic(d.FileName,Encoding.UTF8.GetBytes(json.Serialize(msg["plan"])));
                    else if(name=="model_train.py")WriteAtomic(d.FileName,Program.Resource("dl_engine.py"));
                    else File.Copy(Path.Combine(LearningDir((string)msg["slot"]),name),d.FileName,true);
                    LearningPost(new { @event="status",text="已保存 "+d.FileName,savedPlan=name=="plan.gmnet.json"?msg["plan"]:null});
                }
            }else if(type=="run"||type=="push"||type=="ready"||type=="runContext"){
                browser.CoreWebView2.PostWebMessageAsJson(json.Serialize(new {dlRequest=msg}));
                if(type=="ready"){LearningHistory("history",msg);var _=ProbeLearningEnv();}
            }
        }catch(Exception ex){LearningPost(new {@event="error",message=ex.Message});}
    }
    async Task LearningRun(Dictionary<string,object> msg){
        if(transfer==null||transferId!=Convert.ToInt32(msg["ticket"]))throw new IOException("快照传输已过期");
        var block=transfer;transfer=null;
        var view=studio;
        string job=(string)msg["name"];
        string dir;
        var resolvedPy=ResolvePython();
        string python=resolvedPy.Item1;
        using(block){
            if(trainer!=null||view==null)throw new IOException("工作台忙或已关闭");
            if(String.IsNullOrEmpty(python)||!File.Exists(python))throw new IOException("未检测到可用 Python，请在「环境」中选择解释器或恢复自动发现");
            dir=LearningDir((string)json.Deserialize<Dictionary<string,object>>(job)["slot"]);
            using(var file=File.Create(Path.Combine(dir,"input.bin")))using(var stream=block.OpenStream())stream.CopyTo(file);
        }
        WriteAtomic(Path.Combine(dir,"job.json"),Encoding.UTF8.GetBytes(job));
        await RunLearningProcess(dir,job,python,msg);
    }
    async Task RunLearningProcess(string dir,string job,string python,Dictionary<string,object> msg){
        var view=studio;
        if(trainer!=null||view==null)throw new IOException("工作台忙或已关闭");
        if(String.IsNullOrEmpty(python)||!File.Exists(python))throw new IOException("请先在环境中选择解释器");
        WriteAtomic(Path.Combine(dir,"dl_engine.py"),Program.Resource("dl_engine.py"));
        WriteAtomic(Path.Combine(dir,"field.dll"),Program.Resource("field.dll"));
        var info=new ProcessStartInfo(python,"-I -u -X utf8 dl_engine.py . \""+Path.Combine(dir,"field.dll")+"\" \""+Path.Combine(Application.StartupPath,"python-packages")+"\""){
            WorkingDirectory=dir,UseShellExecute=false,CreateNoWindow=true,RedirectStandardInput=true,RedirectStandardOutput=true,RedirectStandardError=true,StandardOutputEncoding=Encoding.UTF8};
        info.EnvironmentVariables.Remove("GW_DL_GRANTS");
        info.EnvironmentVariables["GW_TRAINING_STARTS"]=Path.Combine(learningRoot,"Starts");
        if(checkingPlugin!=null)throw new IOException("请先等待插件验证结束");
        if(!SafeMode&&pluginPython==python&&pluginSession.Count>0)info.EnvironmentVariables["GW_DL_GRANTS"]=json.Serialize(pluginSession);
        using(var proc=new Process{StartInfo=info}){
            File.Delete(Path.Combine(dir,"cancel.flag"));
            stopRequested=false;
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
                    if(string.IsNullOrWhiteSpace(line)||line[0]!='{'){Debug.WriteLine("DL stdout: "+line);continue;}
                    Dictionary<string,object> evt;
                    try{evt=json.Deserialize<Dictionary<string,object>>(line);}
                    catch(Exception ex){Debug.WriteLine("DL bad json: "+ex.Message);continue;}
                    var tag=(string)evt["event"];
                    if(tag=="done"||tag=="samples"||tag=="error"||tag=="cancelled")end=evt;
                    else LearningPost(evt);
                }
                string err=await stderr;
                await Task.Run(()=>proc.WaitForExit());
                if(view!=studio)return;
                if(stopRequested&&end==null){
                    LearningPost(new{@event="cancelled",message="已强制停止，仅能恢复上一次完整写入的检查点"});
                    return;
                }
                if(end==null)throw new IOException(err.Contains("No module named")?"缺少 Python 依赖，请检查 NumPy 和 PyTorch 安装":"训练已停止或进程意外结束");
                if((string)end["event"]=="done"){
                    if(proc.ExitCode!=0)throw new IOException("训练进程异常退出（退出码 "+proc.ExitCode+"）");
                    if(msg==null){
                        end["event"]=end.ContainsKey("fault")?"faultDone":"surveyReport";
                        LearningPost(end);
                        return;
                    }
                    var core=browser.CoreWebView2;
                    using(var file=File.OpenRead(Path.Combine(dir,"result.bin"))){
                    if(file.Length<=0)throw new IOException("输出结果为空");
                    using(var result=core.Environment.CreateSharedBuffer((ulong)file.Length)){
                        using(var output=result.OpenStream())file.CopyTo(output);
                        end["ticket"]=msg["ticket"];
                        using(var sha=System.Security.Cryptography.SHA256.Create()){
                            file.Seek(0,SeekOrigin.Begin);
                            end["resultSha256"]=BitConverter.ToString(sha.ComputeHash(file)).Replace("-","").ToLowerInvariant();
                        }
                        var extra=json.Serialize(new {dlOutput=end});
                        core.PostSharedBufferToScript(result,CoreWebView2SharedBufferAccess.ReadOnly,extra);
                        view.CoreWebView2.PostSharedBufferToScript(result,CoreWebView2SharedBufferAccess.ReadOnly,extra);
                    }}
                }else LearningPost(end);
            }finally{CancelTrainer();trainer=null;}
        }
    }
}
