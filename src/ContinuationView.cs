using System;
using System.Collections.Generic;
using System.Drawing;
using System.IO;
using System.Text;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

partial class Desktop {
    Form contForm;
    WebView2 contView;
    object contPayload;

    void ContPost(object data) {
        if (contView != null && !contView.IsDisposed && contView.CoreWebView2 != null)
            contView.CoreWebView2.PostWebMessageAsJson(json.Serialize(data));
    }

    async Task OpenContinuation(Dictionary<string, object> msg) {
        try {
            if (msg != null && msg.ContainsKey("payload")) contPayload = msg["payload"];
            if (contForm != null && !contForm.IsDisposed) {
                if (contForm.WindowState == FormWindowState.Minimized)
                    contForm.WindowState = FormWindowState.Normal;
                contForm.Activate();
                ContPost(new { @event = "data", payload = contPayload });
                return;
            }
            Rectangle work = Screen.FromControl(this).WorkingArea;
            int w = Math.Min(1180, work.Width - 60);
            int h = Math.Min(720, work.Height - 60);
            var win = contForm = new Form {
                Text = uiEnglish ? "Drape Continuation　GravWeave beta v0.2.7" : "沿地形延拓对比　GravWeave beta v0.2.7",
                Icon = Icon,
                Width = Math.Min(Math.Max(860, w), work.Width),
                Height = Math.Min(Math.Max(560, h), work.Height),
                MinimumSize = new Size(Math.Min(860, work.Width), Math.Min(560, work.Height)),
                StartPosition = FormStartPosition.CenterParent
            };
            var view = contView = new WebView2 { Dock = DockStyle.Fill, DefaultBackgroundColor=PreferenceColor };
            win.Controls.Add(view);
            win.FormClosed += (s, e) => { contView = null; contForm = null; };
            RememberWindow(win,"continuation");
        win.Show(this);
            var env = browser.CoreWebView2.Environment;
            await view.EnsureCoreWebView2Async(env);
            if (view != contView || win.IsDisposed) return;
            var core = view.CoreWebView2;
            core.Settings.AreDevToolsEnabled = false;
            core.Settings.AreHostObjectsAllowed = false;
            core.Settings.IsStatusBarEnabled = false;
            core.NavigationStarting += (s, a) => a.Cancel = a.Uri != Origin + "cont.html";
            core.NewWindowRequested += (s, a) => a.Handled = true;
            core.AddWebResourceRequestedFilter("*", CoreWebView2WebResourceContext.All);
            core.WebResourceRequested += (s, a) => {
                string url = a.Request.Uri;
                string key = url.StartsWith(Origin, StringComparison.Ordinal) ? url.Substring(Origin.Length) : "";
                string type = key == "cont.html" ? "text/html"
                    : (key == "cont.js" || key == "i18n.js" || key == "continuation.js" || key == "operations.js" || key == "fft.bundle.js") ? "text/javascript"
                    : (key == "cont.css" || key == "ui-theme.css") ? "text/css"
                    : null;
                a.Response = type == null
                    ? env.CreateWebResourceResponse(null, 404, "Not Found", "")
                    : env.CreateWebResourceResponse(
                        new MemoryStream(DesktopResource(key)), 200, "OK",
                        "Content-Type: " + type + "; charset=utf-8\r\nCache-Control: no-store");
            };
            core.WebMessageReceived += (s, a) => {
                if (a.Source != Origin + "cont.html") return;
                string raw = a.WebMessageAsJson;
                BeginInvoke((Action)(() => {
                    if (contView == view) ContCommand(raw);
                }));
            };
            core.Navigate(Origin + "cont.html");
        } catch (Exception ex) {
            Program.AppendDiagnosticLog("error", "contOpen", ex.Message, ex);
            if (contForm != null && !contForm.IsDisposed) contForm.Close();
            if (!IsDisposed)
                MessageBox.Show(this, "无法打开沿地形延拓对比窗口。\n" + Program.SanitizeDiagText(ex.Message), "GravWeave");
        }
    }

    void ContCommand(string raw) {
        try {
            if (raw.Length > 32000000) throw new IOException("导出数据超过容量限制");
            var msg = json.Deserialize<Dictionary<string, object>>(raw);
            if (msg == null || !msg.ContainsKey("type")) throw new IOException("消息缺少 type 字段");
            string type = Convert.ToString(msg["type"]);
            if(type=="focusCommands"){FocusCommands();return;}
            if (type == "ready") {
                ContPost(new { @event = "data", payload = contPayload });
            } else if (type == "sync") {
                if (!IsDisposed && browser.CoreWebView2 != null)
                    browser.CoreWebView2.PostWebMessageAsJson(json.Serialize(new { contSync = true }));
            } else if (type == "apply") {
                foreach (string req in new[] { "lineId", "key", "op", "value" })
                    if (!msg.ContainsKey(req)) throw new IOException("应用参数不完整");
                if (!IsDisposed && browser.CoreWebView2 != null)
                    browser.CoreWebView2.PostWebMessageAsJson(json.Serialize(new { contApply = msg }));
            } else if (type == "save") {
                foreach (string req in new[] { "ext", "name", "data" })
                    if (!msg.ContainsKey(req)) throw new IOException("导出参数不完整");
                string ext = Convert.ToString(msg["ext"]).ToLowerInvariant();
                if (Array.IndexOf(new[] { "png", "svg", "dat", "csv", "txt", "json" }, ext) < 0)
                    throw new IOException("导出格式无效");
                string requestedName = Convert.ToString(msg["name"]);
                string value = Convert.ToString(msg["data"]);
                using (var dlg = new SaveFileDialog()) {
                    dlg.FileName = Program.ExportName(requestedName);
                    dlg.Filter = ext.ToUpperInvariant() + " 文件|*." + ext;
                    dlg.DefaultExt = ext;
                    dlg.InitialDirectory = Directory.Exists(output) ? output : Application.StartupPath;
                    if (dlg.ShowDialog(contForm) == DialogResult.OK) {
                        if (!String.Equals(Path.GetExtension(dlg.FileName), "." + ext, StringComparison.OrdinalIgnoreCase)
                            || String.Equals(Path.GetFileName(dlg.FileName), "topo.dat", StringComparison.OrdinalIgnoreCase))
                            throw new IOException("请检查扩展名并避开原始 topo.dat。");
                        byte[] bytes = ext == "png" ? Convert.FromBase64String(value) : Encoding.UTF8.GetBytes(value);
                        WriteAtomic(dlg.FileName, bytes);
                        Remember(dlg.FileName);
                        ContPost(new { @event = "saved", name = Path.GetFileName(dlg.FileName) });
                    }
                }
            }
        } catch (Exception ex) {
            Program.AppendDiagnosticLog("error", "cont", ex.Message, ex);
            ContPost(new { @event = "error", message = Program.SanitizeDiagText(ex.Message) });
        }
    }
}
