using System;
using System.IO;
using System.Drawing;
using System.Text;
using System.Collections.Generic;
using System.Windows.Forms;

partial class Desktop {
    // Only the native pickers may change filesystem paths. WebView messages
    // carry display/solver preferences, never plugin execution grants.
    readonly Dictionary<string,object> preferences=new Dictionary<string,object>();
    string PreferencesFile { get { return Path.Combine(Path.GetDirectoryName(RecentFile),"settings.json"); } }
    string Preference(string key) {
        object value;
        return preferences.TryGetValue(key,out value)?Convert.ToString(value):"";
    }
    static readonly HashSet<string> PreferenceKeys=new HashSet<string>{
        "theme","lang","motion","fontSize","showPatterns","showCrosshair","autosaveSec","recentLimit",
        "confirmClose","reportLang","sigDigits","defaultPalette","defaultCbMode","defaultDpi",
        "defaultPaper","gpuMode","defaultDownAlpha","defaultDownMode","cacheMiB"
    };
    bool settingsReadOnly;
    void ReadPreferences() {
        if(!File.Exists(PreferencesFile))return;
        try {
            if(new FileInfo(PreferencesFile).Length>131072)throw new InvalidDataException("Settings file too large");
            var stored=json.Deserialize<Dictionary<string,object>>(File.ReadAllText(PreferencesFile,Encoding.UTF8));
            if(stored==null)throw new InvalidDataException("Invalid settings");
            foreach(var pair in stored){
                if(PreferenceKeys.Contains(pair.Key)||pair.Key=="workspacePath"||pair.Key=="cachePath"||pair.Key=="pluginGrants")
                    preferences[pair.Key]=pair.Value;
            }
            ApplyHostSettings(preferences);
        }catch(Exception ex){
            settingsReadOnly=true;
            Program.AppendDiagnosticLog("warning","settings",ex.Message,ex);
        }
    }
    void StorePreferences(Dictionary<string,object> patch) {
        if(patch==null)return;
        foreach(var pair in patch) {
            if(!PreferenceKeys.Contains(pair.Key))continue;
            object value=pair.Value;
            if(value is string&&((string)value).Length>128)continue;
            if(value is string||value is bool||value is int||value is double||value is decimal)preferences[pair.Key]=value;
        }
        try {
            if(settingsReadOnly)throw new IOException(uiEnglish?"Check the unreadable settings.json file.":"settings.json 无法读取，已保留原文件，请检查。");
            preferences["schemaVersion"]=1;
            string data=json.Serialize(preferences);
            if(!File.Exists(PreferencesFile)||File.ReadAllText(PreferencesFile,Encoding.UTF8)!=data)
                WriteAtomic(PreferencesFile,Encoding.UTF8.GetBytes(data));
        }catch(Exception ex) {
            Program.AppendDiagnosticLog("error","settings",ex.Message,ex);
            SettingsPost(new { @event="toast",text=uiEnglish?"Settings were not saved.":"偏好未写入磁盘，请检查 settings.json。",err=true });
        }
    }
    Color PreferenceColor {
        get { return Preference("theme")=="dark"?Color.FromArgb(24,26,28):Color.FromArgb(244,242,236); }
    }
    byte[] DesktopResource(string key) {
        var bytes=Program.Resource(key);
        if(key!="i18n.js"||preferences.Count==0)return bytes;
        // Bootstrap display preferences without exposing paths or plugin grants to every view.
        var initial=DisplayPreferences();
        if(initial.Count==0)return bytes;
        string text="window.gwNativePreferences=JSON.parse("+json.Serialize(json.Serialize(initial))+");\n";
        return Encoding.UTF8.GetBytes(text+Encoding.UTF8.GetString(bytes));
    }
    Dictionary<string,object> DisplayPreferences(){
        var result=new Dictionary<string,object>();
        foreach(var entry in preferences)if(PreferenceKeys.Contains(entry.Key))result[entry.Key]=entry.Value;
        return result;
    }
    string DeploymentMode(){
        string path=Path.Combine(Application.StartupPath,"install-meta.json");
        if(!File.Exists(path))return "portable";
        try{
            if(new FileInfo(path).Length>131072)return "unknown";
            var meta=json.Deserialize<Dictionary<string,object>>(File.ReadAllText(path,Encoding.UTF8));
            string mode=Convert.ToString(meta["mode"]);
            if(mode=="install"||mode=="portable")return mode;
        }catch(Exception ex){Program.AppendDiagnosticLog("warning","install","Cannot read install metadata",ex);}
        return "unknown";
    }
    void SendPreferences() {
        var display=DisplayPreferences();
        var view=new Dictionary<string,object>(display);
        view["workspacePath"]=Preference("workspacePath");
        view["cachePath"]=Preference("cachePath");
        view["configuredPython"]=ReadConfiguredPython()??"";
        var grants=preferences.ContainsKey("pluginGrants")?preferences["pluginGrants"] as Dictionary<string,object>:null;
        view["pluginGrantCount"]=grants==null?0:grants.Count;
        SettingsPost(new { @event="settings",settings=view,mode=DeploymentMode(),safeMode=SafeMode });
        if(!IsDisposed&&browser.CoreWebView2!=null)
            browser.CoreWebView2.PostWebMessageAsJson(json.Serialize(new {settingsApply=display}));
        ContPost(new { @event="settings",settings=display });
        LearningPost(new { @event="settings",settings=display });
    }
    void SetNativePreference(string name) {
        if(name=="workspacePath"||name=="cachePath"){
            using(var d=new FolderBrowserDialog()){
                d.Description=name=="workspacePath"?(uiEnglish?"Default workspace folder":"默认工区目录"):(uiEnglish?"Data cache folder":"数据缓存目录");
                if(Directory.Exists(Preference(name)))d.SelectedPath=Preference(name);
                if(d.ShowDialog(settingsForm)!=DialogResult.OK)return;
                preferences[name]=d.SelectedPath;
            }
        }else if(name=="selectPython"||name=="resetPython"){
            if(trainer!=null||probing)throw new IOException(uiEnglish?"Wait for the current job to finish.":"请等待当前任务结束。");
            if(name=="resetPython")SaveConfiguredPython(null);
            else using(var d=new OpenFileDialog{Filter="Python|python*.exe",Title=uiEnglish?"Choose trusted Python / Conda interpreter":"选择可信的 Python / Conda 解释器"}){
                if(d.ShowDialog(settingsForm)!=DialogResult.OK)return;
                SaveConfiguredPython(d.FileName);
            }
            if(studio!=null&&!studio.IsDisposed){var pending=ProbeLearningEnv();}
        }else if(name=="resetFolders"){
            preferences["workspacePath"]="";preferences["cachePath"]="";
        }else if(name=="revokePlugins"){
            if(!preferences.ContainsKey("pluginGrants")){SettingsPost(new { @event="toast", text=uiEnglish?"No existing grants.":"尚无已保存的插件授权。" });return;}
            if(MessageBox.Show(settingsForm,uiEnglish?"Revoke all local plugin grants?":"确认撤销本地全部插件授权？","GravWeave",MessageBoxButtons.YesNo)!=DialogResult.Yes)return;
            preferences.Remove("pluginGrants");
        }else return;
        StorePreferences(new Dictionary<string,object>());
        SendPreferences();
    }
}
