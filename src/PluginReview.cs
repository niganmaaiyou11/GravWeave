using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Text;
using System.Threading.Tasks;
using System.Windows.Forms;

partial class Desktop {
    readonly Dictionary<string,object> pluginSession=new Dictionary<string,object>();
    Process checkingPlugin;
    string pluginPython;
    string PluginHash(string path){
        if(new FileInfo(path).Length>262144)throw new IOException("插件超过 256 KiB");
        using(var hash=System.Security.Cryptography.SHA256.Create())
            return BitConverter.ToString(hash.ComputeHash(File.ReadAllBytes(path))).Replace("-","").ToLowerInvariant();
    }
    void ClearLearningPlugins(){
        pluginSession.Clear();pluginPython=null;
        if(checkingPlugin!=null&&!checkingPlugin.HasExited)checkingPlugin.Kill();
        LearningPost(new{@event="pluginsCleared"});
    }
    async Task<Dictionary<string,object>> ReadPluginManifest(string interpreter,string checkDir,string manifest){
        var start=new ProcessStartInfo(interpreter,"-I -X utf8 dl_extensions.py --inspect \""+manifest+"\""){
            WorkingDirectory=checkDir,UseShellExecute=false,CreateNoWindow=true,RedirectStandardOutput=true,
            RedirectStandardError=true,StandardErrorEncoding=Encoding.UTF8,StandardOutputEncoding=Encoding.UTF8};
        using(var proc=new Process{StartInfo=start}){
            proc.Start();
            checkingPlugin=proc;
            try{
                var output=proc.StandardOutput.ReadToEndAsync();
                var error=proc.StandardError.ReadToEndAsync();
                if(!await Task.Run(()=>proc.WaitForExit(12000))){proc.Kill();throw new IOException("清单读取超时");}
                if(proc.ExitCode!=0)throw new IOException("清单检查失败 "+(await error).Trim());
                return json.Deserialize<Dictionary<string,object>>(await output);
            }finally{checkingPlugin=null;}
        }
    }
    async Task ReviewLearningPlugin(string role){
        if(SafeMode)throw new IOException(uiEnglish?"External plugins are disabled in safe mode.":"安全模式下已停用外部插件。");
        if(role!="layer"&&role!="loss"&&role!="manifest")throw new IOException("不支持此角色");
        if(checkingPlugin!=null||trainer!=null)throw new IOException("请先结束当前任务");
        string interpreter=ResolvePython().Item1;
        if(string.IsNullOrEmpty(interpreter))throw new IOException("请先选择训练环境");
        var owner=studio;
        using(var picker=new OpenFileDialog{Filter=role=="manifest"?"插件清单|*.gmmodule.json":"Python 单文件|*.py",Title="选择自行编写或已审阅的本地代码"}){
            if(picker.ShowDialog(learning)!=DialogResult.OK)return;
            string checkDir=Path.Combine(learningRoot,"PluginCheck");
            Directory.CreateDirectory(checkDir);
            WriteAtomic(Path.Combine(checkDir,"dl_extensions.py"),Program.Resource("dl_extensions.py"));
            string path=picker.FileName,key=PluginHash(path),sourceHash=key;
            string entry=role=="layer"?"Layer":"WeightedLoss";
            string label=Path.GetFileNameWithoutExtension(path),summary="";
            object grant=new{path,role,entry};
            if(role=="manifest"){
                var meta=await ReadPluginManifest(interpreter,checkDir,path);
                if(owner!=studio)return;
                role=(string)meta["role"];path=(string)meta["path"];entry=(string)meta["entry"];
                key=(string)meta["key"];sourceHash=(string)meta["sourceHash"];
                label=(string)meta["label"]+" "+meta["version"];
                summary=label+"  "+meta["id"]+"\n作者 "+meta["author"]+"　许可 "+meta["license"]+
                    "\n依赖 "+json.Serialize(meta["dependencies"])+"\n清单 "+key+"\n";
                foreach(var pair in pluginSession){
                    var old=pair.Value as Dictionary<string,object>;
                    if(old!=null&&pair.Key!=key&&Equals(old["id"],meta["id"])&&Equals(old["version"],meta["version"]))
                        throw new IOException("相同模块版本内容有变化，请先撤销旧授权");
                }
                grant=meta;
            }
            string notice="只运行你信任的代码。独立 Python 进程不是安全沙箱，可访问当前用户的文件和网络。\n\n"
                +summary+path+"\n入口 "+entry+"\n解释器 "+interpreter+"\nSHA-256 "+sourceHash
                +"\n\n允许使用合成张量试运行，并在本次工作窗口内用于显式启动的训练和推理？";
            if(MessageBox.Show(learning,notice,"授权本地 Python 插件",MessageBoxButtons.YesNo,MessageBoxIcon.Warning,MessageBoxDefaultButton.Button2)!=DialogResult.Yes)return;
            if(pluginPython!=interpreter)ClearLearningPlugins();
            if(pluginSession.Count>=8&&!pluginSession.ContainsKey(key))throw new IOException("每次会话最多 8 个插件");
            var start=new ProcessStartInfo(interpreter,"-I -X utf8 dl_extensions.py "+key+" "+role){
                WorkingDirectory=checkDir,UseShellExecute=false,CreateNoWindow=true,RedirectStandardOutput=true,RedirectStandardError=true,StandardErrorEncoding=Encoding.UTF8};
            start.EnvironmentVariables["GW_DL_GRANTS"]=json.Serialize(new Dictionary<string,object>{{key,grant}});
            LearningPost(new{@event="status",text="正在使用合成张量检查 "+entry+"，可通过方案菜单取消"});
            using(var proc=new Process{StartInfo=start}){
                proc.Start();
                checkingPlugin=proc;
                try{
                    var output=proc.StandardOutput.ReadToEndAsync();
                    var errors=proc.StandardError.ReadToEndAsync();
                    bool finished=await Task.Run(()=>proc.WaitForExit(45000));
                    if(!finished){proc.Kill();throw new IOException("插件试运行超过 45 秒");}
                    if(owner!=studio)return;
                    string error=await errors;
                    if(proc.ExitCode!=0||!(await output).TrimEnd().EndsWith("GW_PLUGIN_OK"))
                        throw new IOException("插件验证失败或已取消 "+entry+" "+error.Substring(Math.Max(0,error.Length-360)));
                    if(PluginHash(path)!=sourceHash||ResolvePython().Item1!=interpreter)throw new IOException("插件或解释器已更改");
                    pluginPython=interpreter;pluginSession[key]=grant;
                    LearningPost(new{@event="pluginReady",key,role,label,unverified=error.Contains("GW_TORCH_UNVERIFIED")});
                }finally{checkingPlugin=null;}
            }
        }
    }
}
