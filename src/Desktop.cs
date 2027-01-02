using System;
using System.IO;
using System.Threading.Tasks;
using System.Runtime.InteropServices;
using System.Linq;
using System.Collections;
using System.Globalization;
using System.Text;
using System.IO.Compression;
using System.Drawing;
using System.Reflection;
using System.Windows.Forms;
using System.Collections.Generic;
using System.Web.Script.Serialization;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

[assembly: AssemblyTitle("GravWeave")]
[assembly: AssemblyProduct("GravWeave")]
[assembly: AssemblyVersion("0.3.0.0")]
[assembly: AssemblyFileVersion("0.3.0.0")]
[assembly: AssemblyInformationalVersion("beta v0.3.0")]
static class Program {
    public static string ExportName(string source){
        string file=Path.GetFileName(source);
        if(System.Text.RegularExpressions.Regex.IsMatch(file,@"^[A-Za-z0-9_. -]+$"))return file;
        string ext=Path.GetExtension(file);
        string stem=ext==".gmpz"||ext==".gmp2"?"workspace":ext==".pdf"?"report":
            ext==".png"||ext==".svg"?"figure":ext==".dat"?"profile":"export";
        return "GravWeave-"+stem+"-"+DateTime.Now.ToString("yyyyMMdd-HHmmss")+ext;
    }
    public static byte[] Resource(string name) {
        using (var input = Assembly.GetExecutingAssembly().GetManifestResourceStream(name))
        using (var output = new MemoryStream()) {
            if (input == null) throw new FileNotFoundException(name);
            input.CopyTo(output);
            return output.ToArray();
        }
    }
    static readonly object DiagLock = new object();
    internal static string DiagLogDir() {
        string baseDir = Environment.GetEnvironmentVariable("GM_TMP") == Application.StartupPath
            ? Application.StartupPath
            : Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "GravWeave");
        return Path.Combine(baseDir, "logs");
    }
    static string RedactAssignments(string input,TimeSpan timeout){
        var options=System.Text.RegularExpressions.RegexOptions.IgnoreCase |
                    System.Text.RegularExpressions.RegexOptions.CultureInvariant;
        var words=new System.Text.RegularExpressions.Regex(@"([A-Za-z0-9_-]+)([""']?\s*[:=]\s*)?",options,timeout);
        var sensitive=new System.Text.RegularExpressions.Regex(@"^(?!(?:max[-_]?tokens|tokenizer(?:[-_]?name)?)$).*(?:password|passwd|secret|token|api[_-]?key|authorization|cookie|credential)",options,timeout);
        var result=new StringBuilder();
        int cursor=0,scan=0;
        while(scan<input.Length){
            var match=words.Match(input,scan);
            if(!match.Success)break;
            scan=match.Index+match.Length;
            if(!match.Groups[2].Success||!sensitive.IsMatch(match.Groups[1].Value))continue;
            result.Append(input,cursor,scan-cursor).Append("[REDACTED]");
            var key=match.Groups[1].Value.ToLowerInvariant();
            if(scan<input.Length&&(input[scan]=='"'||input[scan]=='\'')){
                char quote=input[scan++];
                while(scan<input.Length){
                    char ch=input[scan++];
                    if(ch==quote)break;
                    if(ch=='\\'&&scan<input.Length)scan++;
                }
            }else if(key.Contains("cookie")||key.Contains("authorization")){
                while(scan<input.Length&&"\r\n}".IndexOf(input[scan])<0)scan++;
            }else{
                while(scan<input.Length&&!Char.IsWhiteSpace(input[scan])&&",;&}".IndexOf(input[scan])<0)scan++;
            }
            cursor=scan;
        }
        return result.Append(input,cursor,input.Length-cursor).ToString();
    }
    internal static string SanitizeDiagText(string text) {
        if (String.IsNullOrEmpty(text)) return "";
        string bounded = text.Length > 4096 ? text.Substring(0, 4096) : text;
        var timeout = TimeSpan.FromMilliseconds(100);
        try {
            string s = System.Text.RegularExpressions.Regex.Replace(RedactAssignments(bounded,timeout), @"[\r\n]+", " ", System.Text.RegularExpressions.RegexOptions.None, timeout);
            s = System.Text.RegularExpressions.Regex.Replace(s, @"[A-Za-z]:[\\/]+Users[\\/]+[^\\/\r\n""':;*?<>|]+", "%USERPROFILE%", System.Text.RegularExpressions.RegexOptions.IgnoreCase, timeout);
            s = System.Text.RegularExpressions.Regex.Replace(s, @"/(home|Users)/[^/\r\n""':;*?<>|]+", "$HOME", System.Text.RegularExpressions.RegexOptions.IgnoreCase, timeout);
            s = System.Text.RegularExpressions.Regex.Replace(s, @"(?:Bearer|Basic)\s+[A-Za-z0-9._~+/=\-]{4,}", "Auth [REDACTED]", System.Text.RegularExpressions.RegexOptions.IgnoreCase, timeout);
            s = System.Text.RegularExpressions.Regex.Replace(s, @"\b(sk-[A-Za-z0-9_\-]{12,}|ghp_[A-Za-z0-9]{16,}|AIza[A-Za-z0-9_\-]{16,})\b", "[REDACTED_KEY]", System.Text.RegularExpressions.RegexOptions.None, timeout);
            s = System.Text.RegularExpressions.Regex.Replace(s, @"(?<![A-Za-z0-9._%+\-])[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}", "[REDACTED_EMAIL]", System.Text.RegularExpressions.RegexOptions.None, timeout);
            return s.Length > 2000 ? s.Substring(0, 2000) : s;
        } catch (System.Text.RegularExpressions.RegexMatchTimeoutException) {
            return "[REDACTED_TIMEOUT]";
        }
    }
    internal static void AppendDiagnosticLog(string level, string scope, string message, Exception ex = null) {
        string full = message ?? "";
        if (ex != null) {
            full += " | " + ex.GetType().Name + ": " + ex.Message;
            if (ex.InnerException != null) full += " | Inner: " + ex.InnerException.GetType().Name + ": " + ex.InnerException.Message;
            if (!String.IsNullOrEmpty(ex.StackTrace)) full += " | Stack: " + ex.StackTrace;
        }
        string line = DateTime.UtcNow.ToString("o") + " [" + SanitizeDiagText(level) + "] " + SanitizeDiagText(scope) + ": " + SanitizeDiagText(full) + Environment.NewLine;
        lock (DiagLock) {
            try {
                bool created;
                using (var mutex = new System.Threading.Mutex(false, @"Local\GravWeave-DiagLog", out created)) {
                    bool held = false;
                    try {
                        try { held = mutex.WaitOne(500); } catch (System.Threading.AbandonedMutexException) { held = true; }
                        if (!held) return;
                        string dir = DiagLogDir();
                        Directory.CreateDirectory(dir);
                        string logFile = Path.Combine(dir, "app.log");
                        if (File.Exists(logFile) && new FileInfo(logFile).Length > 524288) {
                            string prev = logFile + ".1";
                            string tmp = logFile + ".rot";
                            if (File.Exists(tmp)) File.Delete(tmp);
                            File.Move(logFile, tmp);
                            try {
                                if (File.Exists(prev)) File.Replace(tmp, prev, null);
                                else File.Move(tmp, prev);
                            } catch {
                                if (File.Exists(tmp) && !File.Exists(logFile)) File.Move(tmp, logFile);
                            }
                        }
                        File.AppendAllText(logFile, line, new UTF8Encoding(false));
                    } finally {
                        if (held) mutex.ReleaseMutex();
                    }
                }
            } catch (IOException) {} catch (UnauthorizedAccessException) {}
        }
    }
    [STAThread]
    static void Main() {
        Application.SetUnhandledExceptionMode(UnhandledExceptionMode.CatchException);
        Application.ThreadException += (s, e) => {
            AppendDiagnosticLog("fatal", "ui", "Unhandled thread exception", e.Exception);
            MessageBox.Show("发生未处理界面异常，已写入脱敏诊断日志。\n" + SanitizeDiagText(e.Exception.Message), "GravWeave");
        };
        AppDomain.CurrentDomain.UnhandledException += (s, e) => {
            var ex = e.ExceptionObject as Exception;
            AppendDiagnosticLog("fatal", "runtime", ex != null ? "Unhandled domain exception" : "unknown", ex);
        };
        TaskScheduler.UnobservedTaskException += (s, e) => {
            AppendDiagnosticLog("error", "task", "Unobserved task exception", e.Exception);
            e.SetObserved();
        };
        AppDomain.CurrentDomain.AssemblyResolve += (sender, e) => {
            string name = new AssemblyName(e.Name).Name;
            if (name == "Microsoft.Web.WebView2.Core" || name == "Microsoft.Web.WebView2.WinForms")
                return Assembly.Load(Resource(name+".dll"));
            return null;
        };
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        Application.Run(new Desktop());
    }
}

sealed class StartupView : Control {
    int progress;
    bool night;
    public bool English,SkipMotion;
    string label="准备本地资源";
    readonly System.Windows.Forms.Timer fade=new System.Windows.Forms.Timer{Interval=16};
    int alpha=255;
    public StartupView(){
        Dock=DockStyle.Fill;DoubleBuffered=true;ResizeRedraw=true;
        SetNight(false);
        fade.Tick+=(s,e)=>{alpha=Math.Max(0,alpha-27);Invalidate();if(alpha==0){fade.Stop();Hide();}};
    }
    public void SetNight(bool dark){
        night=dark;BackColor=night?Color.FromArgb(24,26,28):Color.FromArgb(244,242,236);
        ForeColor=night?Color.FromArgb(230,228,222):Color.FromArgb(29,31,33);
    }
    public void Stage(int n,string message){progress=n;label=message;Invalidate();}
    public void Finish(){if(progress==4)return;Stage(4,English?"Ready":"已就绪");if(SkipMotion||!SystemInformation.IsMenuAnimationEnabled)Hide();else fade.Start();}
    protected override void Dispose(bool disposing){if(disposing)fade.Dispose();base.Dispose(disposing);}
    protected override void OnPaint(PaintEventArgs e){
        if(alpha<=0)return;
        var g=e.Graphics;
        g.TextRenderingHint=System.Drawing.Text.TextRenderingHint.ClearTypeGridFit;
        g.SmoothingMode=System.Drawing.Drawing2D.SmoothingMode.AntiAlias;
        g.PixelOffsetMode=System.Drawing.Drawing2D.PixelOffsetMode.HighQuality;
        g.TranslateTransform(Width/2f,Height/2f);
        g.ScaleTransform(g.DpiX/96f,g.DpiY/96f);
        var accent=Color.FromArgb(alpha,night?Color.FromArgb(109,169,184):Color.FromArgb(27,77,92));
        var muted=Color.FromArgb((int)(alpha*0.66f),night?Color.FromArgb(182,188,194):Color.FromArgb(72,78,84));
        var gCol=Color.FromArgb(alpha,ForeColor);
        var wRed=Color.FromArgb(alpha,night?Color.FromArgb(217,117,94):Color.FromArgb(200,94,71));
        var wMid=Color.FromArgb(alpha,night?Color.FromArgb(156,166,174):Color.FromArgb(118,128,136));
        var wBlu=Color.FromArgb(alpha,night?Color.FromArgb(107,168,199):Color.FromArgb(49,115,148));
        var datumCol=Color.FromArgb((int)(alpha*0.18f),ForeColor);
        var saved=g.Save();
        g.TranslateTransform(-144f,-66f);
        using(var datumPen=new Pen(datumCol,1.2f)){
            datumPen.StartCap=System.Drawing.Drawing2D.LineCap.Round;
            datumPen.EndCap=System.Drawing.Drawing2D.LineCap.Round;
            g.DrawLine(datumPen,1.5f,41.5f,54.5f,41.5f);
        }
        using(var wBrush=new System.Drawing.Drawing2D.LinearGradientBrush(
            new PointF(13f,46f),new PointF(53f,21f),wRed,wBlu)){
            var blend=new System.Drawing.Drawing2D.ColorBlend(4){
                Colors=new[]{wRed,wMid,wBlu,wBlu},
                Positions=new[]{0f,0.40f,0.82f,1f}
            };
            wBrush.InterpolationColors=blend;
            using(var wPath=new System.Drawing.Drawing2D.GraphicsPath())
            using(var wPen=new Pen(wBrush,5.2f))
            using(var gPen=new Pen(gCol,6.2f)){
                wPath.AddBezier(19.5f,43.2f,21.8f,43.6f,23.2f,38.8f,25.3f,33.2f);
                wPath.AddBezier(25.3f,33.2f,27.4f,27.5f,30.5f,27.5f,32.9f,34.4f);
                wPath.AddBezier(32.9f,34.4f,35.8f,44.4f,39.4f,44.4f,46.8f,25.8f);
                wPen.StartCap=System.Drawing.Drawing2D.LineCap.Round;
                wPen.EndCap=System.Drawing.Drawing2D.LineCap.Round;
                wPen.LineJoin=System.Drawing.Drawing2D.LineJoin.Round;
                gPen.StartCap=System.Drawing.Drawing2D.LineCap.Round;
                gPen.EndCap=System.Drawing.Drawing2D.LineCap.Round;
                g.DrawPath(wPen,wPath);
                g.DrawArc(gPen,8f,10.5f,34f,33.6f,109f,205f);
            }
        }
        using(var lb=new SolidBrush(wBlu))
        using(var rb=new SolidBrush(wRed)){
            const float dx=29f,dy=21.2f;
            g.FillPolygon(lb,new[]{new PointF(dx-5.2f,dy),new PointF(dx,dy-2.5f),new PointF(dx,dy+2.5f)});
            g.FillPolygon(rb,new[]{new PointF(dx+5.2f,dy),new PointF(dx,dy-2.5f),new PointF(dx,dy+2.5f)});
        }
        g.Restore(saved);
        using(var ink=new SolidBrush(gCol))
        using(var subInk=new SolidBrush(muted))
        using(var bar=new SolidBrush(accent))
        using(var track=new SolidBrush(Color.FromArgb(alpha/6,ForeColor)))
        using(var title=new Font("Microsoft YaHei UI",19,FontStyle.Bold,GraphicsUnit.Pixel))
        using(var sub=new Font("Microsoft YaHei UI",12,GraphicsUnit.Pixel))
        using(var small=new Font("Microsoft YaHei UI",12.5f,GraphicsUnit.Pixel))
        using(var rightFmt=new StringFormat{Alignment=StringAlignment.Far}){
            g.DrawString("GravWeave beta v0.3.0",title,ink,-75f,-55f);
            g.DrawString(English?"Geophysical workbench":"重磁全流程解释平台",sub,subInk,-74f,-29f);
            g.FillRectangle(track,-143f,18f,286f,3f);
            g.FillRectangle(bar,-143f,18f,286f*progress/4f,3f);
            g.DrawString(label,small,subInk,-144f,32f);
            g.DrawString(progress+" / 4",small,subInk,143f,32f,rightFmt);
        }
    }
}
partial class Desktop : Form {
    const string Origin = "https://geomodel.local/";
    [DllImport("kernel32", CharSet=CharSet.Unicode, SetLastError=true)]
    static extern IntPtr LoadLibrary(string dll);
    [DllImport("kernel32", CharSet=CharSet.Ansi, ExactSpelling=true)]
    static extern IntPtr GetProcAddress(IntPtr module, string name);
    [UnmanagedFunctionPointer(CallingConvention.Cdecl)]
    delegate int Kernel(double[] input, UIntPtr size, IntPtr target, UIntPtr count, IntPtr cancel);
    IntPtr cancellation, planeCancel;
    int planeJobId;
    Kernel planeFft, briggs;
    [StructLayout(LayoutKind.Sequential)]
    struct MemoryStatus {
        public uint length,load;
        public ulong physical,available,page,freePage,virtualSize,freeVirtual,extended;
    }
    [DllImport("kernel32.dll")]
    static extern bool GlobalMemoryStatusEx(ref MemoryStatus status);
    static long FreeBytes(){
        var m=new MemoryStatus();
        m.length=(uint)Marshal.SizeOf(m);
        if(!GlobalMemoryStatusEx(ref m))throw new IOException("无法读取可用物理内存");
        return (long)Math.Min(m.available,m.freePage);
    }
    Kernel compute, sensitivity, solvePcg, polyForward, polyCuda;
    IntPtr imagingCancel, stationCancel;
    int jobId;
    CoreWebView2SharedBuffer lastGrid;
    double[] gridSpec;
    int gridRequest;
    readonly WebView2 browser = new WebView2();
    readonly JavaScriptSerializer json = new JavaScriptSerializer { MaxJsonLength = 64000000 };
    readonly string home = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "GravWeave");
    readonly string output = Path.Combine(Application.StartupPath, "output");
    bool dirty;
    bool confirmClose = true;
    int recentLimit = 15;
    readonly Dictionary<string,string> content = new Dictionary<string,string> {
        {"index.html","text/html; charset=utf-8"}, {"app.css","text/css; charset=utf-8"},
        {"work-notice.js","text/javascript; charset=utf-8"},{"i18n.js","text/javascript; charset=utf-8"},{"palettes.js","text/javascript; charset=utf-8"},{"presentation.js","text/javascript; charset=utf-8"},{"ops.js","text/javascript; charset=utf-8"},{"ui-wiring.js","text/javascript; charset=utf-8"},{"streaming.js","text/javascript; charset=utf-8"},{"qc.js","text/javascript; charset=utf-8"},
        {"workbench.js","text/javascript; charset=utf-8"},{"workbench.css","text/css"},
        {"tensor.js","text/javascript; charset=utf-8"},{"hub.js","text/javascript; charset=utf-8"},{"polyhedron.js","text/javascript"},{"composer.js","text/javascript"},{"igrf14coeffs.txt","text/plain; charset=utf-8"},{"field.js","text/javascript; charset=utf-8"},{"volume.js","text/javascript; charset=utf-8"},{"pcg.js","text/javascript; charset=utf-8"},{"analysis.js","text/javascript; charset=utf-8"},{"inversion-dat.js","text/javascript; charset=utf-8"},{"imaging.js","text/javascript; charset=utf-8"},
        {"channels.js","text/javascript; charset=utf-8"},{"archive.js","text/javascript; charset=utf-8"},{"segy-export.js","text/javascript; charset=utf-8"},{"fft.bundle.js","text/javascript"},{"seismic-core.js","text/javascript; charset=utf-8"},{"section.html","text/html; charset=utf-8"},{"ui-theme.css","text/css; charset=utf-8"},{"section.css","text/css; charset=utf-8"},{"delivery.js","text/javascript; charset=utf-8"},{"cube.js","text/javascript; charset=utf-8"},{"cube-view.js","text/javascript; charset=utf-8"},{"section.js","text/javascript; charset=utf-8"},{"seismic-assets.js","text/javascript; charset=utf-8"},{"joint.js","text/javascript; charset=utf-8"},{"joint-core.js","text/javascript; charset=utf-8"},{"joint-solver.js","text/javascript; charset=utf-8"},{"reference.js","text/javascript; charset=utf-8"},{"segy.js","text/javascript"},{"segy-view.js","text/javascript"},{"survey-io.js","text/javascript; charset=utf-8"},{"methods.js","text/javascript; charset=utf-8"},
        {"plane.js","text/javascript; charset=utf-8"},{"plane.bundle.js","text/javascript; charset=utf-8"},{"replay.bundle.js","text/javascript; charset=utf-8"},
        {"THIRD-PARTY.txt","text/plain; charset=utf-8"},
        {"commands.js","text/javascript; charset=utf-8"},{"command-ui.js","text/javascript; charset=utf-8"},{"command-ui.css","text/css"},
        {"survey-flow.js","text/javascript; charset=utf-8"},{"survey-batch.js","text/javascript; charset=utf-8"},{"workspace-view.js","text/javascript; charset=utf-8"},{"platform.js","text/javascript; charset=utf-8"},{"platform.css","text/css"},
        {"continuation.js","text/javascript; charset=utf-8"},{"operations.js","text/javascript; charset=utf-8"},{"learning.js","text/javascript; charset=utf-8"},{"app.js","text/javascript; charset=utf-8"}, {"solver.js","text/javascript; charset=utf-8"},
         {"app.png","image/png"},
        
        {"README.md","text/plain; charset=utf-8"},{"WebView2-LICENSE.txt","text/plain; charset=utf-8"}
    };
    void SetMinimum(Rectangle work, double scale) {
        MinimumSize = new Size(Math.Min((int)(900*scale),work.Width),Math.Min((int)(650*scale),work.Height));
    }
    protected override void WndProc(ref Message m) {
        if(m.Msg==0x02E0) { // WM_DPICHANGED, including hosts without WinForms app.config
            Rectangle target=Rectangle.FromLTRB(Marshal.ReadInt32(m.LParam),Marshal.ReadInt32(m.LParam,4),
                Marshal.ReadInt32(m.LParam,8),Marshal.ReadInt32(m.LParam,12));
            SetMinimum(Screen.FromRectangle(target).WorkingArea,(m.WParam.ToInt64()&65535)/96.0);
            if(WindowState==FormWindowState.Normal) Bounds=target;
            PerformLayout();
        }
        base.WndProc(ref m);
    }
    readonly StartupView splash=new StartupView();
    string ThemeFile {get{return Path.Combine(Path.GetDirectoryName(RecentFile),"theme.txt");}}
    string RecentFile {get{return Path.Combine(Environment.GetEnvironmentVariable("GM_TMP")==Application.StartupPath?Application.StartupPath:home,"recent.json");}}
    Dictionary<string,string> Recent(){
        try{
            var recent=new Dictionary<string,string>(StringComparer.OrdinalIgnoreCase);
            if(File.Exists(RecentFile))foreach(var entry in json.Deserialize<Dictionary<string,string>>(File.ReadAllText(RecentFile)).OrderBy(x=>x.Value))recent[entry.Key]=entry.Value;
            return recent;
        }catch(Exception ex){System.Diagnostics.Trace.WriteLine(ex.Message);}
        return new Dictionary<string,string>(StringComparer.OrdinalIgnoreCase);
    }
    void Remember(string path,bool remove=false){
        if(path==null||!new[]{".gmp",".gmp2",".gmpz",".gmproj"}.Contains(Path.GetExtension(path).ToLowerInvariant()))return;
        try{
            var recent=Recent();
            recent.Remove(path);
            if(!remove)recent[path]=DateTime.UtcNow.ToString("o");
            WriteAtomic(RecentFile,Encoding.UTF8.GetBytes(json.Serialize(recent.OrderByDescending(x=>x.Value).Take(Math.Max(5,Math.Min(50,recentLimit))).ToDictionary(x=>x.Key,x=>x.Value))));
        }catch(Exception ex){System.Diagnostics.Trace.WriteLine(ex.Message);}
    }
    string CheckedRecent(string path){
        if(!Recent().ContainsKey(path)||!File.Exists(path))throw new IOException("文件不存在或已从最近工区移除。");
        return path;
    }
    static readonly bool SafeMode=Environment.GetCommandLineArgs().Skip(1).Any(a=>String.Equals(a,"--safe-mode",StringComparison.OrdinalIgnoreCase));
    public Desktop() {
        Text = "GravWeave beta v0.3.0";
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        StartPosition = FormStartPosition.CenterScreen;
        Rectangle work = Screen.PrimaryScreen.WorkingArea;
        AutoScaleMode=AutoScaleMode.None;
        double scale;
        using(var graphics=Graphics.FromHwnd(IntPtr.Zero))scale=graphics.DpiX/96.0;
        ClientSize = new Size((int)Math.Min(work.Width-50*scale,1480*scale),(int)Math.Min(work.Height-85*scale,930*scale));
        SetMinimum(work,scale);
        if (work.Width < 1400*scale || work.Height < 820*scale) WindowState = FormWindowState.Maximized;
        browser.Dock = DockStyle.Fill;
        RememberWindow(this,"main");
        ReadPreferences();
        if(SafeMode)Text+=uiEnglish?" [Safe mode]":" [安全模式]";
        splash.English=uiEnglish;
        splash.SkipMotion=Preference("motion")=="off"||Preference("motion")=="reduced";
        if(uiEnglish)splash.Stage(0,"Preparing local resources");
        try{splash.SetNight(preferences.ContainsKey("theme")?Preference("theme")=="dark":File.Exists(ThemeFile)&&File.ReadAllText(ThemeFile)=="night");}
        catch(Exception ex){
            if(!(ex is IOException || ex is UnauthorizedAccessException))throw;
            Program.AppendDiagnosticLog("warning","theme","Unable to read legacy theme",ex);
            splash.SetNight(false);
        }
        BackColor=splash.BackColor;
        browser.DefaultBackgroundColor=BackColor;
        Controls.Add(browser);Controls.Add(splash);splash.BringToFront();
        FormClosed += (sender,e)=>EndDb();
        Shown += Init;
        FormClosing += (sender,e) => {
            if(savingArchive){e.Cancel=true;MessageBox.Show(this,"正在写入工区，完成后请再次关闭。","GravWeave");return;}
            if (dirty && confirmClose && MessageBox.Show(this,uiEnglish ? "You have unsaved changes. Discard and exit?" : "当前工程有未保存的更改。确定放弃并退出？","GravWeave",
                MessageBoxButtons.YesNo, MessageBoxIcon.Warning,MessageBoxDefaultButton.Button2) != DialogResult.Yes)
                e.Cancel = true;
            if(!e.Cancel)ClearRecovery();
        };
    }
    async void Init(object sender, EventArgs e) {
        try {
            Directory.CreateDirectory(home);
            string loader = Path.Combine(home,"WebView2Loader.dll");
            byte[] bytes = Program.Resource("WebView2Loader.dll");
            if (!File.Exists(loader) || !System.Linq.Enumerable.SequenceEqual(File.ReadAllBytes(loader),bytes))
                WriteAtomic(loader,bytes);
            CoreWebView2Environment.SetLoaderDllFolderPath(home);
            splash.Stage(1,uiEnglish?"Loading solver and graphics":"载入求解器与图形环境");
            var kernelTask=Task.Run(()=>{
            byte[] code=Program.Resource("field.dll");
            string hash=BitConverter.ToString(System.Security.Cryptography.SHA256.Create().ComputeHash(code)).Replace("-","");
            string lib=Path.Combine(home,"field-"+hash+".dll");
            if(!File.Exists(lib)||!File.ReadAllBytes(lib).SequenceEqual(code)) WriteAtomic(lib,code);
            var module=LoadLibrary(lib);
            if(module==IntPtr.Zero)throw new InvalidOperationException(uiEnglish?"Unable to load the native solver.":"原生计算库加载失败。");
            compute=(Kernel)Marshal.GetDelegateForFunctionPointer(GetProcAddress(module,"compute"),typeof(Kernel));
            briggs=(Kernel)Marshal.GetDelegateForFunctionPointer(GetProcAddress(module,"briggs"),typeof(Kernel));
            planeFft=(Kernel)Marshal.GetDelegateForFunctionPointer(GetProcAddress(module,"plane_fft"),typeof(Kernel));
            polyCuda=(Kernel)Marshal.GetDelegateForFunctionPointer(GetProcAddress(module,"poly_cuda"),typeof(Kernel));
            polyForward=(Kernel)Marshal.GetDelegateForFunctionPointer(GetProcAddress(module,"poly_forward"),typeof(Kernel));
            solvePcg=(Kernel)Marshal.GetDelegateForFunctionPointer(GetProcAddress(module,"pcg_desktop"),typeof(Kernel));
            sensitivity=(Kernel)Marshal.GetDelegateForFunctionPointer(GetProcAddress(module,"sensitivity"),typeof(Kernel));
            });
            var env = await CoreWebView2Environment.CreateAsync(null,Path.Combine(home,"Browser"));
            splash.Stage(2,uiEnglish?"Initializing views":"初始化交互视图");
            await browser.EnsureCoreWebView2Async(env);
            await kernelTask;
            splash.Stage(3,uiEnglish?"Preparing workspace and tools":"准备工区与工具栏");
            var core = browser.CoreWebView2;
            core.Settings.AreDefaultContextMenusEnabled = false;
            core.Settings.AreDevToolsEnabled = false;
            core.Settings.IsStatusBarEnabled = false;
            core.Settings.IsZoomControlEnabled = false;
            core.Settings.AreBrowserAcceleratorKeysEnabled = false;
            core.Settings.AreHostObjectsAllowed = false;
            core.NavigationStarting += (s,a) => a.Cancel = a.Uri != Origin+"index.html";
            core.NewWindowRequested += (s,a) => a.Handled = true;
            core.AddWebResourceRequestedFilter("*", CoreWebView2WebResourceContext.All);
            core.WebResourceRequested += (s,a) => {
                string url = a.Request.Uri;
                string key = url.StartsWith(Origin, StringComparison.Ordinal) ? url.Substring(Origin.Length) : "";
                if (content.ContainsKey(key)) {
                    a.Response = env.CreateWebResourceResponse(new MemoryStream(DesktopResource(key)),200,"OK",
                        "Content-Type: "+content[key]+"\r\nCache-Control: no-store");
                } else a.Response = env.CreateWebResourceResponse(null,404,"Not Found","");
            };
            core.ProcessFailed += (s, a) => {
                Program.AppendDiagnosticLog("fatal", "webview", "ProcessFailed kind=" + a.ProcessFailedKind + " reason=" + a.Reason);
            };
            core.WebMessageReceived += Message;
            core.Navigate(Origin+"index.html");
        } catch (Exception ex) {
            Program.AppendDiagnosticLog("error", "init", "Startup initialization failed", ex);
            string hint=uiEnglish?"Check the Microsoft Edge WebView2 Runtime and your user folder permissions.":"请检查 Microsoft Edge WebView2 运行时及用户目录权限。";
            MessageBox.Show(this,hint+Environment.NewLine+Program.SanitizeDiagText(ex.Message),uiEnglish?"Startup failed":"启动失败");
            Close();
        }
    }

    static void WriteAtomic(string path, byte[] bytes) {
        WriteFile(path,stream=>stream.Write(bytes,0,bytes.Length));
    }
    static void WriteFile(string path, Action<Stream> write) {
        string tmp = Path.Combine(Path.GetDirectoryName(path),Path.GetRandomFileName());
        try {
            using(var file=new FileStream(tmp,FileMode.CreateNew,FileAccess.Write,FileShare.None)){
                write(file);
                file.Flush(true);
            }
            if (File.Exists(path)) File.Replace(tmp,path,null);
            else File.Move(tmp,path);
        } finally { if (File.Exists(tmp)) File.Delete(tmp); }
    }
    static byte[] Decode(string name, string value) {
        return (name.EndsWith(".png") || name=="profile-report.pdf") ? Convert.FromBase64String(value) : Encoding.UTF8.GetBytes(value);
    }
    static void WriteGrid(Stream stream,double[] data,double[] grid,string mode){
        int width=(int)grid[0],height=(int)grid[1],size=width*height;
        var culture=CultureInfo.InvariantCulture;
        string[] x=Enumerable.Range(0,width).Select(i=>(grid[2]+i*grid[3]).ToString("G15",culture)).ToArray();
        using(var writer=new StreamWriter(stream,new UTF8Encoding(false),65536,true)){
            for(int j=height-1;j>=0;j--){
                string z=(-(grid[4]+j*grid[5])).ToString("G15",culture);
                for(int i=0;i<width;i++){
                    int idx=i+width*j;
                    writer.Write(x[i]);writer.Write('\t');writer.Write(z);
                    if(mode!="m"){writer.Write('\t');writer.Write(data[idx].ToString("G15",culture));}
                    if(mode!="g"){writer.Write('\t');writer.Write(data[idx+size].ToString("G15",culture));}
                    writer.WriteLine();
                }
            }
        }
    }
    async Task SaveResults(string path,Dictionary<string,object> msg,string ext){
        var spec=gridSpec;
        double[] gridData=null;
        if(msg.ContainsKey("gridId")){
            if(lastGrid==null||Convert.ToInt32(msg["gridId"])!=gridRequest)
                throw new InvalidOperationException("网格已更新，请重新导出。");
            gridData=new double[2*(int)spec[0]*(int)spec[1]];
            Marshal.Copy(lastGrid.Buffer,gridData,0,gridData.Length);
        }
        string mode=msg.ContainsKey("mode")?(string)msg["mode"]:"both";
        await Task.Run(()=>WriteFile(path,stream=>{
            if(ext=="zip"){
                using(var zip=new ZipArchive(stream,ZipArchiveMode.Create,true,Encoding.UTF8)){
                    var entries=(Dictionary<string,object>)msg["data"];
                    foreach(var entry in entries){
                        if(Path.GetFileName(entry.Key)!=entry.Key)throw new IOException("无效文件名");
                        byte[] bytes=Decode(entry.Key,(string)entry.Value);
                        using(var target=zip.CreateEntry(entry.Key).Open())target.Write(bytes,0,bytes.Length);
                    }
                    if(gridData!=null)using(var target=zip.CreateEntry("section.dat",CompressionLevel.Fastest).Open())
                        WriteGrid(target,gridData,spec,mode);
                }
            }else if(gridData!=null&&ext=="dat")WriteGrid(stream,gridData,spec,mode);
            else{
                var bytes=Decode("file."+ext,(string)msg["data"]);
                stream.Write(bytes,0,bytes.Length);
            }
        }));
    }
    async void Grid(Dictionary<string,object> msg, bool imaging) {
        bool stations=(string)msg["action"]=="stations";
        if(imagingCancel!=IntPtr.Zero&&msg.ContainsKey("selfCheck")&&true.Equals(msg["selfCheck"])){
            browser.CoreWebView2.PostWebMessageAsJson(json.Serialize(new{id=msg["id"],error=uiEnglish?"Solver busy. Retry when idle.":"计算正在进行，请稍后再自检。"}));
            return;
        }
        if(stations){
            if(stationCancel!=IntPtr.Zero)Marshal.WriteInt32(stationCancel,1);
        }else if(imaging){
            if(imagingCancel!=IntPtr.Zero)Marshal.WriteInt32(imagingCancel,1);
        }else CancelGrid();
        int ticket=jobId;
        int kernelStatus=0;
        var token=Marshal.AllocHGlobal(2*sizeof(int));
        Marshal.WriteInt32(token,4,0);
        System.Windows.Forms.Timer monitor=null;
        Marshal.WriteInt32(token,0);
        if(stations)stationCancel=token;else if(imaging)imagingCancel=token;else cancellation=token;
        try {
            var input=((ArrayList)msg["data"]).Cast<object>().Select(Convert.ToDouble).ToArray();
            var method=(string)msg["action"]=="poly"?(msg.ContainsKey("gpu")&&Convert.ToBoolean(msg["gpu"])?polyCuda:polyForward):(string)msg["action"]=="pcg"?solvePcg:(imaging&&!stations?sensitivity:compute);
            if(stations&&(input.Length<8||input[1]!=-1||input[0]!=Convert.ToInt32(msg["count"])))throw new IOException("测点列表无效");
            int count=imaging?Convert.ToInt32(msg["count"]):checked((int)input[0]*(int)input[1]);
            if(count<1 || count>4000000)throw new Exception("网格超限");
            var core=browser.CoreWebView2;
            var block=core.Environment.CreateSharedBuffer((ulong)count*16);
            try {
                var ptr=block.Buffer;
                if(method==solvePcg){
                    monitor=new System.Windows.Forms.Timer{Interval=250};
                    int last=0;
                    monitor.Tick+=(s,e)=>{
                        if(IsDisposed||imagingCancel!=token)return;
                        var progress=Marshal.ReadInt32(token,4);
                        if(progress>last){
                            core.PostWebMessageAsJson(json.Serialize(new{id=msg["id"],progress}));
                            last=progress;
                        }
                    };
                    monitor.Start();
                }
                int status=await Task.Run(()=>method(input,(UIntPtr)input.Length,ptr,(UIntPtr)count,token));
                if(IsDisposed || (!imaging && ticket!=jobId))return;
                if(Marshal.ReadInt32(token)!=0)throw new OperationCanceledException("计算已取消");
                if(status==-9)throw new Exception("有界 DOI 主解或参考平移试算未收敛，请增加迭代上限");
                if(status==-8)throw new Exception("测点位于多面体内部、表面或边界附近");
                kernelStatus=status;
                if(status==-5)throw new Exception("CUDA 初始化或执行失败，请检查 NVIDIA 驱动和显存，或改用 CPU 无矩阵。");
                if(status==-7)throw new Exception("偏差准则试算未收敛，请增加迭代上限、调整残差阈值或 α 中心。");
                if(status==-6)throw new Exception("随机迹 GCV 候选或探针未收敛，请增加迭代次数或增大 α 中心。");
                if(status==-4)throw new Exception("GCV 分解或自由度估计失败，请检查网格或增大正则化系数。");
                if(status==-3)throw new Exception("求解出现数值异常，请检查数据量纲、正则化系数和参考模型。");
                if(status!=0)throw new Exception("网格参数错误");
                core.PostSharedBufferToScript(block,CoreWebView2SharedBufferAccess.ReadOnly,json.Serialize(new {id=msg["id"],count,imaging}));
                if(!imaging){
                    if(lastGrid!=null)lastGrid.Dispose();
                    lastGrid=block;
                    gridSpec=input.Take(6).ToArray();
                    gridRequest=Convert.ToInt32(msg["id"]);
                }
            }finally{if(block!=lastGrid)block.Dispose();}
        } catch(Exception ex) {
            if (!(ex is OperationCanceledException)) Program.AppendDiagnosticLog("error", "grid", "Grid/imaging failure", ex);
            if(!IsDisposed)browser.CoreWebView2.PostWebMessageAsJson(json.Serialize(new {id=msg["id"],error=Program.SanitizeDiagText(ex.Message),kernelStatus}));
        } finally {
            if(monitor!=null)monitor.Dispose();
            if(stationCancel==token)stationCancel=IntPtr.Zero;
            if(imagingCancel==token)imagingCancel=IntPtr.Zero;
            if(cancellation==token)cancellation=IntPtr.Zero;
            Marshal.FreeHGlobal(token);
        }
    }
    void CancelGrid() {
        if(cancellation!=IntPtr.Zero)Marshal.WriteInt32(cancellation,1);
        jobId++;
    }
    void Message(object sender, CoreWebView2WebMessageReceivedEventArgs e) {
        if (e.Source != Origin+"index.html") return;
        Dictionary<string,object> msg;
        try{msg=json.Deserialize<Dictionary<string,object>>(e.WebMessageAsJson);}
        catch(Exception ex){
            Program.AppendDiagnosticLog("error", "ipc", "Message deserialize failed", ex);
            MessageBox.Show(this,"传输失败，请减少数据量。\n"+Program.SanitizeDiagText(ex.Message),"GravWeave");
            return;
        }
        string action = (string)msg["action"];
        string[] picked=null;
        if(action=="assetHash"||action=="assetPack"){
            try {picked=e.AdditionalObjects.Cast<CoreWebView2File>().Select(f=>f.Path).ToArray();}
            catch(Exception){picked=null;}
        }
        string dropped=null;
        if(action=="dropProject"){
            try{
                var file=e.AdditionalObjects[0] as CoreWebView2File;
                if(file!=null)dropped=file.Path;
            }catch(Exception ex){System.Diagnostics.Trace.WriteLine(ex.Message);}
        }
        if(action=="uiReady"){splash.Finish();if(settingsReadOnly)browser.CoreWebView2.PostWebMessageAsJson(json.Serialize(new {preferencesError=true}));return;}
        if(action=="theme"){
            bool night = (bool)msg["night"];
            try{WriteAtomic(ThemeFile,Encoding.UTF8.GetBytes(night?"night":"day"));}
            catch(Exception ex){System.Diagnostics.Trace.WriteLine(ex.Message);}
            StorePreferences(new Dictionary<string,object>{{"theme",night?"dark":"light"}});
            var themePatch = new { @event = "settings", settings = new { theme = night ? "dark" : "light" } };
            SettingsPost(themePatch);
            LearningPost(themePatch);
            return;
        }
        if(action=="settingsChanged"){
            var patch = msg.ContainsKey("settings") ? msg["settings"] as Dictionary<string,object> : null;
            if(patch != null){
                ApplyHostSettings(patch);
                StorePreferences(patch);
                var payload = new { @event = "settings", settings = patch };
                SettingsPost(payload);
                LearningPost(payload);
            }
            return;
        }
        if(action=="diagLog"){
            string rawLvl=msg.ContainsKey("level")?Convert.ToString(msg["level"]):"info";
            string lvl=(rawLvl=="debug"||rawLvl=="info"||rawLvl=="warn"||rawLvl=="error"||rawLvl=="fatal")?rawLvl:"info";
            string sc=msg.ContainsKey("scope")?Convert.ToString(msg["scope"]):"web";
            string mText=msg.ContainsKey("message")?Convert.ToString(msg["message"]):"";
            Program.AppendDiagnosticLog(lvl,sc,mText);
            return;
        }
        if(action=="cancelImaging"){
            if(imagingCancel!=IntPtr.Zero)Marshal.WriteInt32(imagingCancel,1);
            return;
        }
        if(action=="cancelPlane"){if(planeCancel!=IntPtr.Zero)Marshal.WriteInt32(planeCancel,1);return;}
        if(action=="cancelGrid"){CancelGrid();return;}
        if(action=="poly"||action=="pcg"||action=="grid"||action=="sensitivity"||action=="stations"){Grid(msg,action!="grid");return;}
        if (action=="dirty") {dirty=(bool)msg["value"];if(!dirty&&!savingArchive)ClearRecovery();return;}
        // WebView2 回调返回后再进入本地对话框的消息循环。
        BeginInvoke((Action)(async () => {
            object result = null;
            string error = null;
            try {
                if(action=="buildId")result=typeof(Program).Assembly.ManifestModule.ModuleVersionId.ToString("D");
                else if(action=="nativeReport")result=await Task.Run(()=>NativeReport());
                else if(action=="releaseQuery")result=await Task.Run(()=>LatestRelease());
                else if(action=="releaseHash")result=await CheckArchive();
                else if(action=="sectionOpen")await OpenSection((string)msg["channel"]);
                else if(action=="assetHash"){
                    if(picked==null||picked.Length!=1)throw new IOException("请通过文件选择框关联外部资料");
                    string ticket=(string)msg["ticket"];
                    using(var job=new System.Threading.CancellationTokenSource()){
                        hashTasks.Add(ticket,job);
                        try{result=await Task.Run(()=>AssetHash(picked[0],job.Token));}
                        finally{hashTasks.Remove(ticket);}
                    }
                }else if(action=="assetCancel"){
                    System.Threading.CancellationTokenSource job;
                    if(hashTasks.TryGetValue((string)msg["ticket"],out job))job.Cancel();
                }else if(action=="assetPack"){
                    var hashes=((IEnumerable)msg["hashes"]).Cast<string>().ToArray();
                    result=await PackAssets(picked,hashes);
                }else if(action=="indexGet"||action=="indexPut"){
                    string root=IndexRoot();
                    int quota;
                    if(!Int32.TryParse(Preference("cacheMiB"),out quota))quota=512;
                    result=await Task.Run(()=>TraceCache(action,(string)msg["key"],action=="indexPut"?(string)msg["data"]:null,root,Math.Min(8192,Math.Max(256,quota))));
                }else if(action=="memoryBudget")result=FreeBytes();
                else if(action=="batchChoose")result=SelectBatchFolder();
                else if(action=="batchSave")result=SaveBatchFile(msg);
                else if(action=="batchEnd"){if(exportTicket!=null&&exportTicket==msg["ticket"] as string)exportTicket=null;}
                else if(action=="batchLocate"&&Directory.Exists(exportFolder))System.Diagnostics.Process.Start("explorer.exe","\""+exportFolder+"\"");
                else if(action=="settingsOpen")await OpenSettings();
                else if(action=="dlOpen")await OpenLearning();
                else if(action=="dlFeedback")LearningPost(msg["feedback"]);
                else if(action=="dlRun")await LearningRun(msg);
                else if(action=="planeFft"||action=="briggs"){
                    if(transfer==null||transferId!=Convert.ToInt32(msg["ticket"]))throw new IOException("平面数据传输过期");
                    var block=transfer;transfer=null;
                    using(block){
                        var length=checked((int)(block.Size/8));
                        if(length<15||length>16777226||block.Size%8!=0)throw new IOException("平面网格大小无效");
                        var input=new double[length];
                        Marshal.Copy(block.Buffer,input,0,length);
                        if(planeCancel!=IntPtr.Zero)Marshal.WriteInt32(planeCancel,1);
                        var token=Marshal.AllocHGlobal(4);
                        Marshal.WriteInt32(token,0);
                        int pTicket=++planeJobId;
                        planeCancel=token;
                        try{
                            bool grid=action=="briggs";
                            bool autoDown=!grid && input[4]==1 && (input[6]==-1 || input[6]==-2);
                            int count=grid?checked((int)input[0]*(int)input[1]+2):length-10+(autoDown?2:0);
                            if(count<=0||count>16777218)throw new IOException("平面尺寸超限");
                            var method=grid?briggs:planeFft;
                            using(var response=browser.CoreWebView2.Environment.CreateSharedBuffer((ulong)count*8)){
                            var dst=response.Buffer;
                            int code=await Task.Run(()=>method(input,(UIntPtr)length,dst,(UIntPtr)count,token));
                            if(pTicket!=planeJobId||Marshal.ReadInt32(token)!=0)throw new IOException("已停止平面计算");
                            if(code!=0)throw new IOException(code==1?"已停止平面计算":"请检查测点分布、平面网格和求解参数");
                            if(!IsDisposed)browser.CoreWebView2.PostSharedBufferToScript(response,CoreWebView2SharedBufferAccess.ReadOnly,json.Serialize(new{id=msg["id"],planeCount=count}));
                            }
                            return;
                        }finally{
                            if(planeCancel==token)planeCancel=IntPtr.Zero;
                            Marshal.FreeHGlobal(token);
                        }
                    }
                }else if(action=="dropProject"){
                    if(String.IsNullOrEmpty(dropped)||!File.Exists(dropped)||!new[]{".gmp",".gmp2",".gmpz",".gmproj"}.Contains(Path.GetExtension(dropped).ToLowerInvariant()))throw new IOException("拖放路径不可用，请从文件菜单打开。");
                    Remember(dropped);result=dropped;
                }else if(action=="recentList"){
                    result=Recent().OrderByDescending(x=>x.Value).Select(x=>new{path=x.Key,name=Path.GetFileName(x.Key),date=x.Value,exists=File.Exists(x.Key)}).ToArray();
                }else if(action=="recentRemove"){
                    Remember((string)msg["path"],true);
                }else if(action.StartsWith("db",StringComparison.Ordinal)){
                    result=DbAction(action,msg);
                    if(action=="dbRead")return;
                }else if(action=="allocate"){
                    AllocateTransfer(msg);return;
                }else if(action=="pack"||action=="backup"||action=="editBackup"||action=="unpack"||action=="abandon"){
                    result=await FinishTransfer(msg,action);
                    if(!dirty)ClearRecovery();
                    if(action=="unpack")return;
                }else if(action=="recoveries"){
                    result=RecoveryList();
                }else if(action=="restore"||action=="restoreEdit"){
                    var file=RecoveryPath((string)msg["recovery"]);
                    if(action=="restoreEdit")file+=".edit";
                    if(action=="restore"||File.Exists(file)){
                        using(var stream=File.OpenRead(file))await PostArchive(stream,msg["id"],"recovered.gmpz");
                        return;
                    }
                }else if(action=="folder"){
                    Directory.CreateDirectory(output);
                    System.Diagnostics.Process.Start("explorer.exe","\""+output+"\"");
                } else if (action=="open"||action=="startup"||action=="recentOpen") {
                    string selectedFile=null;
                    if(action=="recentOpen")selectedFile=CheckedRecent((string)msg["path"]);
                    else if(action=="startup"){
                            string[] args=Environment.GetCommandLineArgs().Where((a,i)=>i==0||!String.Equals(a,"--safe-mode",StringComparison.OrdinalIgnoreCase)).ToArray();
                            if(args.Length>2)throw new IOException(uiEnglish?"Open one workspace at a time.":"每次仅可指定一个工区。");
                            if(args.Length>1){
                                if(!new[]{".gmpz",".gmp2",".gmp",".gmproj"}.Contains(Path.GetExtension(args[1]).ToLowerInvariant()))
                                    throw new IOException("启动时仅支持 .gmp、.gmp2、.gmpz 或 .gmproj。");
                                if(!File.Exists(args[1]))throw new IOException("找不到工区文件，请检查路径或访问权限。");
                                selectedFile=Path.GetFullPath(args[1]);
                            }
                    }else using(var dlg=new OpenFileDialog()){
                        if(Directory.Exists(Preference("workspacePath")))dlg.InitialDirectory=Preference("workspacePath");
                        dlg.Filter = (string)msg["ext"]=="gmp" ? "重磁工区 (*.gmpz;*.gmp2;*.gmp;*.gmproj)|*.gmpz;*.gmp2;*.gmp;*.gmproj" :
                            "测线及网格数据|*.dat;*.csv;*.txt;*.xyz;*.asc;*.grd;*.tiff;*.tif;*.dxf;*.shp";
                        if(dlg.ShowDialog(this)==DialogResult.OK)selectedFile=dlg.FileName;
                    }
                    if(selectedFile!=null&&Path.GetExtension(selectedFile).Equals(".gmproj",StringComparison.OrdinalIgnoreCase)){
                        Remember(selectedFile);result=new{database=selectedFile};
                    }else if(selectedFile!=null){
                            Remember(selectedFile);
                            var info = new FileInfo(selectedFile);
                            if(info.Length==0||info.Length>256L*1024*1024)throw new IOException("请选择 1 字节至 256 MB 的文件。");
                            if(info.Extension.Equals(".gmpz",StringComparison.OrdinalIgnoreCase)){
                                using(var stream=info.OpenRead())await PostArchive(stream,msg["id"],info.Name);
                                return;
                            }
                            using(var block=browser.CoreWebView2.Environment.CreateSharedBuffer((ulong)info.Length)){
                                using(var stream=block.OpenStream())
                                using(var input=info.OpenRead())await input.CopyToAsync(stream);
                                browser.CoreWebView2.PostSharedBufferToScript(block,CoreWebView2SharedBufferAccess.ReadOnly,json.Serialize(new {id=msg["id"],name=info.Name}));
                            }
                            return;
                    }
                } else if (action=="profileReportPdf") {
                    var settings=browser.CoreWebView2.Environment.CreatePrintSettings();
                    settings.ShouldPrintBackgrounds=true;
                    settings.ShouldPrintHeaderAndFooter=false;
                    settings.MarginLeft=settings.MarginRight=settings.MarginTop=settings.MarginBottom=0;
                    settings.PageWidth=210.0/25.4;
                    settings.PageHeight=297.0/25.4;
                    using(var stream=await browser.CoreWebView2.PrintToPdfStreamAsync(settings))
                    using(var bytes=new MemoryStream()){
                        await stream.CopyToAsync(bytes);
                        if(bytes.Length==0||bytes.Length>16000000)throw new IOException("报告为空或超过 16 MB，请缩小图件");
                        result=Convert.ToBase64String(bytes.ToArray());
                    }
                } else if (action=="save") {
                    string ext=(string)msg["ext"];
                    if (Array.IndexOf(new string[]{"gmp","gmp2","png","dat","csv","txt","zip","svg","pdf","dxf","md","grd","json","vtk"},ext)<0)
                        throw new IOException("文件格式无效。");
                    using (var dlg=new SaveFileDialog()) {
                        dlg.FileName=Program.ExportName((string)msg["name"]);
                        dlg.Filter=ext.ToUpperInvariant()+" 文件|*."+ext;
                        dlg.DefaultExt=ext;
                        if(Directory.Exists(Preference("workspacePath")))dlg.InitialDirectory=Preference("workspacePath");
                        else if (Directory.Exists(output)) dlg.InitialDirectory=output;
                        else dlg.InitialDirectory=Application.StartupPath;
                        if (dlg.ShowDialog(this)==DialogResult.OK) {
                            if (!String.Equals(Path.GetExtension(dlg.FileName),"."+ext,StringComparison.OrdinalIgnoreCase)
                                || String.Equals(Path.GetFileName(dlg.FileName),"topo.dat",StringComparison.OrdinalIgnoreCase))
                                throw new IOException("请检查扩展名并避开原始 topo.dat。");
                            if(ext=="pdf"){
                                string tmp=Path.Combine(Path.GetDirectoryName(dlg.FileName),Guid.NewGuid().ToString()+".pdf");
                                try{
                                    var settings=browser.CoreWebView2.Environment.CreatePrintSettings();
                                    if(msg.ContainsKey("paper")&&msg["paper"]!=null){
                                        var paper=Convert.ToString(msg["paper"]);
                                        if(Array.IndexOf(new[]{"A4-P","A4-L","A3-P","A3-L","Letter-P"},paper)<0)
                                            throw new IOException("不支持的纸张");
                                        bool wide=paper.EndsWith("-L",StringComparison.Ordinal);
                                        double width=paper.StartsWith("A3")?297:paper=="Letter-P"?215.9:210;
                                        double height=paper.StartsWith("A3")?420:paper=="Letter-P"?279.4:297;
                                        settings.PageWidth=(wide?height:width)/25.4;
                                        settings.PageHeight=(wide?width:height)/25.4;
                                    }
                                    settings.ShouldPrintBackgrounds=true;
                                    settings.ShouldPrintHeaderAndFooter=false;
                                    settings.MarginLeft=settings.MarginRight=settings.MarginTop=settings.MarginBottom=0;
                                    if(!await browser.CoreWebView2.PrintToPdfAsync(tmp,settings))throw new IOException("PDF 输出失败");
                                    WriteAtomic(dlg.FileName,File.ReadAllBytes(tmp));
                                } finally {if(File.Exists(tmp))File.Delete(tmp);}
                            }else{
                                await SaveResults(dlg.FileName,msg,ext);
                            }
                            Remember(dlg.FileName);result=Path.GetFileName(dlg.FileName);
                        }
                    }
                }
            } catch(Exception ex) {
                Program.AppendDiagnosticLog("error", "action", action, ex);
                error=Program.SanitizeDiagText(ex.Message);
            }
            if(!IsDisposed)browser.CoreWebView2.PostWebMessageAsJson(json.Serialize(new {id=msg["id"],result,error}));
        }));
    }
}
