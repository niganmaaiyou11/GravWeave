using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Text;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

partial class Desktop {
    Form settingsForm;
    WebView2 settingsView;

    void SettingsPost(object data) {
        if (settingsView != null && !settingsView.IsDisposed && settingsView.CoreWebView2 != null)
            settingsView.CoreWebView2.PostWebMessageAsJson(json.Serialize(data));
    }

    bool uiEnglish;

    void ApplyHostSettings(Dictionary<string, object> patch) {
        if (patch == null) return;
        if (patch.ContainsKey("theme")) {
            bool isDark = Convert.ToString(patch["theme"]) == "dark";
            try { WriteAtomic(ThemeFile, Encoding.UTF8.GetBytes(isDark ? "night" : "day")); } catch {}
        }
        if (patch.ContainsKey("confirmClose")) {
            try { confirmClose = Convert.ToBoolean(patch["confirmClose"]); } catch {}
        }
        if (patch.ContainsKey("recentLimit")) {
            try { recentLimit = Math.Max(5, Math.Min(50, Convert.ToInt32(patch["recentLimit"]))); } catch {}
        }
        if (patch.ContainsKey("lang")) {
            uiEnglish = Convert.ToString(patch["lang"]) == "en-US";
            if (settingsForm != null && !settingsForm.IsDisposed)
                settingsForm.Text = uiEnglish ? "Settings　GravWeave beta v0.2.8" : "设置　GravWeave beta v0.2.8";
            if (contForm != null && !contForm.IsDisposed)
                contForm.Text = uiEnglish ? "Drape Continuation　GravWeave beta v0.2.8" : "沿地形延拓对比　GravWeave beta v0.2.8";
            if (learning != null && !learning.IsDisposed)
                learning.Text = uiEnglish ? "Deep Learning Inversion　GravWeave beta v0.2.8" : "深度学习反演　GravWeave beta v0.2.8";
        }
    }

    async Task OpenSettings() {
        try {
            if (settingsForm != null && !settingsForm.IsDisposed) {
                if (settingsForm.WindowState == FormWindowState.Minimized)
                    settingsForm.WindowState = FormWindowState.Normal;
                settingsForm.Activate();
                SendPreferences();
                return;
            }
            Rectangle work = Screen.FromControl(this).WorkingArea;
            double scale;
            using (var g = Graphics.FromHwnd(IntPtr.Zero)) scale = g.DpiX / 96.0;
            int w = Math.Min((int)(960 * scale), work.Width - (int)(60 * scale));
            int h = Math.Min((int)(660 * scale), work.Height - (int)(60 * scale));
            var win = settingsForm = new Form {
                Text = uiEnglish ? "Settings　GravWeave beta v0.2.8" : "设置　GravWeave beta v0.2.8",
                Icon = Icon,
                AutoScaleMode = AutoScaleMode.None,
                Width = Math.Min(Math.Max((int)(720 * scale), w), work.Width),
                Height = Math.Min(Math.Max((int)(500 * scale), h), work.Height),
                MinimumSize = new Size(Math.Min((int)(680 * scale), work.Width), Math.Min((int)(460 * scale), work.Height)),
                StartPosition = FormStartPosition.CenterParent
            };
            var view = settingsView = new WebView2 { Dock = DockStyle.Fill, DefaultBackgroundColor=PreferenceColor };
            win.Controls.Add(view);
            win.FormClosed += (s, e) => { settingsView = null; settingsForm = null; };
            RememberWindow(win,"settings");
        win.Show(this);
            var env = browser.CoreWebView2.Environment;
            await view.EnsureCoreWebView2Async(env);
            if (view != settingsView || win.IsDisposed) return;
            var core = view.CoreWebView2;
            core.Settings.AreDevToolsEnabled = false;
            core.Settings.AreHostObjectsAllowed = false;
            core.Settings.IsStatusBarEnabled = false;
            core.NavigationStarting += (s, a) => a.Cancel = a.Uri != Origin + "settings.html";
            core.NewWindowRequested += (s, a) => a.Handled = true;
            core.AddWebResourceRequestedFilter("*", CoreWebView2WebResourceContext.All);
            core.WebResourceRequested += (s, a) => {
                string url = a.Request.Uri;
                string key = url.StartsWith(Origin, StringComparison.Ordinal) ? url.Substring(Origin.Length) : "";
                string type = key == "settings.html" ? "text/html"
                    : (key == "settings.js" || key == "i18n.js" || key == "palettes.js") ? "text/javascript"
                    : (key == "settings.css" || key == "ui-theme.css") ? "text/css"
                    : key == "app.png" ? "image/png"
                    : null;
                a.Response = type == null
                    ? env.CreateWebResourceResponse(null, 404, "Not Found", "")
                    : env.CreateWebResourceResponse(
                        new MemoryStream(DesktopResource(key)), 200, "OK",
                        "Content-Type: " + type + (type == "image/png" ? "" : "; charset=utf-8") + "\r\nCache-Control: no-store");
            };
            core.WebMessageReceived += (s, a) => {
                if (a.Source != Origin + "settings.html") return;
                string raw = a.WebMessageAsJson;
                BeginInvoke((Action)(() => {
                    if (settingsView == view) SettingsCommand(raw);
                }));
            };
            core.Navigate(Origin + "settings.html");
        } catch (Exception ex) {
            Program.AppendDiagnosticLog("error", "settingsOpen", ex.Message, ex);
            if (settingsForm != null && !settingsForm.IsDisposed) settingsForm.Close();
            if (!IsDisposed)
                MessageBox.Show(this, "无法打开设置窗口。\n" + Program.SanitizeDiagText(ex.Message), "GravWeave");
        }
    }

    void SettingsCommand(string raw) {
        try {
            if (raw.Length > 262144) throw new IOException("设置消息过大");
            var msg = json.Deserialize<Dictionary<string, object>>(raw);
            if (msg == null || !msg.ContainsKey("type")) return;
            string type = Convert.ToString(msg["type"]);
            if(type=="focusCommands"){FocusCommands();return;}
            if(type=="preference"&&msg.ContainsKey("name")){SetNativePreference(Convert.ToString(msg["name"]));}
            else if(type=="clearTraceCache"){
                var count=TraceCache("clear","","",IndexRoot(),0);
                SettingsPost(new { @event="toast",text=uiEnglish?"Removed indexes: "+count:"已清理索引 "+count });
            }
            else if (type == "ready") {
                SendPreferences();
            } else if (type == "close") {
                if (settingsForm != null && !settingsForm.IsDisposed) settingsForm.Close();
            } else if (type == "update" && msg.ContainsKey("settings")) {
                var patch = msg["settings"] as Dictionary<string, object>;
                ApplyHostSettings(patch);
                StorePreferences(patch);
                if (!IsDisposed && browser.CoreWebView2 != null)
                    browser.CoreWebView2.PostWebMessageAsJson(json.Serialize(new { settingsApply = msg["settings"] }));
                ContPost(new { @event = "settings", settings = msg["settings"] });
                LearningPost(new { @event = "settings", settings = msg["settings"] });
            } else if (type == "action" && msg.ContainsKey("name")) {
                string name = Convert.ToString(msg["name"]);
                if(name=="openConfig"||name=="openCache"){
                    string folder=name=="openConfig"?Path.GetDirectoryName(PreferencesFile):IndexRoot();
                    Directory.CreateDirectory(folder);
                    Process.Start(new ProcessStartInfo(folder){UseShellExecute=true});
                }else if (name == "openLogs") {
                    string dir = Program.DiagLogDir();
                    Directory.CreateDirectory(dir);
                    Process.Start("explorer.exe", dir);
                } else if (name == "openRecovery") {
                    string dir = Path.Combine(home, "Recovery");
                    Directory.CreateDirectory(dir);
                    Process.Start("explorer.exe", dir);
                } else if (name == "clearRecent") {
                    try {
                        if (File.Exists(RecentFile)) File.Delete(RecentFile);
                        SettingsPost(new { @event = "toast", text = "recentCleared" });
                        if (!IsDisposed && browser.CoreWebView2 != null)
                            browser.CoreWebView2.PostWebMessageAsJson(json.Serialize(new { recentCleared = true }));
                    } catch (Exception ex) {
                        SettingsPost(new { @event = "toast", text = Program.SanitizeDiagText(ex.Message), err = true });
                    }
                } else if (name == "openDl") {
                    if (settingsForm != null && !settingsForm.IsDisposed) settingsForm.WindowState = FormWindowState.Minimized;
                    BeginInvoke((Action)(async () => await OpenLearning()));
                } else if (name == "openOps" || name == "openHelp") {
                    if (!IsDisposed) Activate();
                    if (!IsDisposed && browser.CoreWebView2 != null)
                        browser.CoreWebView2.PostWebMessageAsJson(json.Serialize(new { settingsAction = name }));
                }
            }
        } catch (Exception ex) {
            Program.AppendDiagnosticLog("error", "settings", ex.Message, ex);
            SettingsPost(new { @event = "toast", text = Program.SanitizeDiagText(ex.Message), err = true });
        }
    }
}
