// Windows-only shell for the same two localhost consoles. No global key hooks.
using System;
using System.Drawing;
using System.IO;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

sealed class PatrolWindow : Form {
    readonly WebView2 view = new WebView2();
    readonly string role;
    readonly Uri home;
    readonly Label status = new Label();
    FormWindowState previous;
    int retries;

    [STAThread]
    static void Main(string[] args) {
        if (args.Length != 1 || (args[0] != "flight" && args[0] != "gateway")) return;
        Application.EnableVisualStyles();
        Application.Run(new PatrolWindow(args[0]));
    }

    public PatrolWindow(string name) {
        role = name;
        bool flight = role == "flight";
        home = new Uri(flight ? "http://localhost:8081/" : "http://localhost:8080/");
        Text = flight ? "林巡 · 飞行模拟台" : "林巡 · 地面指挥中心";
        BackColor = Color.FromArgb(11,12,16);
        ForeColor = Color.White;
        var area = Screen.PrimaryScreen.WorkingArea;
        StartPosition = FormStartPosition.Manual;
        Size = new Size(Math.Min(1600, area.Width - 48), Math.Min(960, area.Height - 48));
        Location = flight ? new Point(area.Left + 4,area.Top + 4)
                          : new Point(area.Right - Width - 4,area.Bottom - Height - 4);
        status.Text = "正在连接 " + Text + " …";
        status.Dock = view.Dock = DockStyle.Fill;
        status.TextAlign = ContentAlignment.MiddleCenter;
        view.DefaultBackgroundColor = BackColor;
        Controls.Add(status);
        Controls.Add(view);
        Shown += Start;
    }

    async void Start(object sender, EventArgs args) {
        try {
            string profile = Path.GetFullPath(Path.Combine(AppDomain.CurrentDomain.BaseDirectory,
                "..", ".work", "webview2", role));
            var env = await CoreWebView2Environment.CreateAsync(null, profile);
            await view.EnsureCoreWebView2Async(env);
            var core = view.CoreWebView2;
            core.Settings.AreBrowserAcceleratorKeysEnabled = false;
            core.Settings.IsZoomControlEnabled = false;
            core.Settings.AreHostObjectsAllowed = false;
            core.Settings.IsBuiltInErrorPageEnabled = false;
            core.NavigationStarting += (o,e) => {
                Uri target;
                e.Cancel = !Uri.TryCreate(e.Uri,UriKind.Absolute,out target)
                    || target.GetLeftPart(UriPartial.Authority) != home.GetLeftPart(UriPartial.Authority);
            };
            core.ContainsFullScreenElementChanged += (o,e) => {
                if (core.ContainsFullScreenElement) {
                    previous = WindowState;
                    WindowState = FormWindowState.Normal;
                    FormBorderStyle = FormBorderStyle.None;
                    WindowState = FormWindowState.Maximized;
                } else {
                    FormBorderStyle = FormBorderStyle.Sizable;
                    WindowState = previous;
                }
            };
            await core.AddScriptToExecuteOnDocumentCreatedAsync(
                "Object.defineProperty(window,'patrolDesktop',{value:true})");
            core.NavigationCompleted += async (o,e) => {
                if (e.IsSuccess) {
                    status.Visible = false;
                    view.Focus();
                } else if (retries++ < 30) {
                    await Task.Delay(1000);
                    if (!IsDisposed) core.Navigate(home.AbsoluteUri);
                } else status.Text = "未连接 " + home + "  请先启动对应的 WSL 服务。";
            };
            core.Navigate(home.AbsoluteUri);
        } catch (Exception error) {
            status.Text = "无法载入 WebView2。可在浏览器打开 " + home + "\n" + error.Message;
        }
    }
}
