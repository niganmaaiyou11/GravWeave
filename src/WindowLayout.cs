using System;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Text;
using System.Windows.Forms;
using Microsoft.Win32;

partial class Desktop {
    // Store fractions of the work area so taskbar and resolution changes are respected.
    public sealed class SavedWindow {
        public string Monitor {get;set;}
        public double X {get;set;}
        public double Y {get;set;}
        public double W {get;set;}
        public double H {get;set;}
        public bool Maximized {get;set;}
    }
    void FocusCommands() {
        if(IsDisposed||browser.CoreWebView2==null)return;
        if(WindowState==FormWindowState.Minimized)WindowState=FormWindowState.Normal;
        Activate();
        browser.Focus();
        browser.CoreWebView2.PostWebMessageAsJson("{\"focusCommands\":true}");
    }
    void RememberWindow(Form win,string role) {
        if(SafeMode)return;
        string path=Path.Combine(Path.GetDirectoryName(RecentFile),"window-"+role+".json");
        var minimum=win.MinimumSize;
        Action<Screen,Rectangle> place=(screen,rect)=>{
            var area=screen.WorkingArea;
            win.MinimumSize=new Size(Math.Min(area.Width,minimum.Width),Math.Min(area.Height,minimum.Height));
            int w=Math.Min(area.Width,Math.Max(Math.Max(320,win.MinimumSize.Width),rect.Width));
            int h=Math.Min(area.Height,Math.Max(Math.Max(240,win.MinimumSize.Height),rect.Height));
            int x=Math.Max(area.Left,Math.Min(rect.X,area.Right-w));
            int y=Math.Max(area.Top,Math.Min(rect.Y,area.Bottom-h));
            win.Bounds=new Rectangle(x,y,w,h);
        };
        try {
            if(File.Exists(path)&&new FileInfo(path).Length<4096){
                var saved=json.Deserialize<SavedWindow>(File.ReadAllText(path));
                if(saved!=null&&saved.W>0&&saved.W<=3&&saved.H>0&&saved.H<=3&&Math.Abs(saved.X)<=3&&Math.Abs(saved.Y)<=3){
                    var screen=Screen.AllScreens.FirstOrDefault(s=>s.DeviceName==saved.Monitor)??Screen.PrimaryScreen;
                    var a=screen.WorkingArea;
                    win.StartPosition=FormStartPosition.Manual;
                    win.WindowState=FormWindowState.Normal;
                    place(screen,new Rectangle(a.Left+(int)Math.Round(saved.X*a.Width),a.Top+(int)Math.Round(saved.Y*a.Height),
                        (int)Math.Round(saved.W*a.Width),(int)Math.Round(saved.H*a.Height)));
                    if(saved.Maximized)win.WindowState=FormWindowState.Maximized;
                }
            }
        }catch(Exception ex){Program.AppendDiagnosticLog("warning","layout","Cannot restore "+role,ex);}
        bool maximized=win.WindowState==FormWindowState.Maximized;
        win.Resize+=(s,e)=>{if(win.WindowState!=FormWindowState.Minimized)maximized=win.WindowState==FormWindowState.Maximized;};
        Action save=()=>{
            try{
                var b=win.WindowState==FormWindowState.Normal?win.Bounds:win.RestoreBounds;
                if(b.Width<1||b.Height<1)return;
                var screen=Screen.FromRectangle(b);
                var a=screen.WorkingArea;
                var saved=new SavedWindow{Monitor=screen.DeviceName,Maximized=maximized,
                    X=(b.Left-a.Left)/(double)a.Width,Y=(b.Top-a.Top)/(double)a.Height,
                    W=b.Width/(double)a.Width,H=b.Height/(double)a.Height};
                Directory.CreateDirectory(Path.GetDirectoryName(path));
                WriteAtomic(path,Encoding.UTF8.GetBytes(json.Serialize(saved)));
            }catch(Exception ex){Program.AppendDiagnosticLog("warning","layout","Cannot save "+role,ex);}
        };
        var delayed=new System.Windows.Forms.Timer{Interval=450};
        delayed.Tick+=(s,e)=>{delayed.Stop();save();};
        EventHandler schedule=(s,e)=>{
            if(!win.Visible||win.WindowState==FormWindowState.Minimized)return;
            delayed.Stop();delayed.Start();
        };
        win.Shown+=schedule;
        win.LocationChanged+=schedule;
        win.Resize+=schedule;
        win.FormClosing+=(s,e)=>{delayed.Stop();save();};
        win.Disposed+=(s,e)=>delayed.Dispose();
        EventHandler displays=(s,e)=>{
            if(!win.IsHandleCreated||win.IsDisposed)return;
            try{
                win.BeginInvoke((Action)(()=>{
                    if(win.IsDisposed||win.WindowState!=FormWindowState.Normal)return;
                    var b=win.Bounds;
                    var target=Screen.AllScreens.FirstOrDefault(sc=>sc.WorkingArea.Contains(new Point(b.Left+b.Width/2,b.Top+16)));
                    if(target==null)place(Screen.PrimaryScreen,b);
                }));
            }catch(InvalidOperationException){}
        };
        SystemEvents.DisplaySettingsChanged+=displays;
        win.Disposed+=(s,e)=>SystemEvents.DisplaySettingsChanged-=displays;
    }
}
