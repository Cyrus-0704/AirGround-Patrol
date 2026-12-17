// Windows-only shell for the same two localhost consoles. No global key hooks.
using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Threading;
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
    readonly CancellationTokenSource closing = new CancellationTokenSource();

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
        status.Text = "正在初始化 " + Text + " …";
        status.Dock = view.Dock = DockStyle.Fill;
        status.TextAlign = ContentAlignment.MiddleCenter;
        view.DefaultBackgroundColor = BackColor;
        Controls.Add(status);
        Controls.Add(view);
        Shown += Start;
        FormClosed += (o,e) => closing.Cancel();
    }

    // Probe only the local HTTP document. Opening a second WebSocket would seize control.
    static bool WaitForService(int port, CancellationToken stop) {
        var elapsed = Stopwatch.StartNew();
        while (!stop.IsCancellationRequested && elapsed.Elapsed.TotalSeconds < 45) {
            var request = (HttpWebRequest)WebRequest.Create("http://127.0.0.1:" + port + "/");
            request.Method = "HEAD";
            request.Proxy = null;
            request.AllowAutoRedirect = false;
            request.KeepAlive = false;
            request.Timeout = 300;
            try {
                using (var response = (HttpWebResponse)request.GetResponse()) {
                    return response.StatusCode == HttpStatusCode.OK;
                }
            } catch (WebException error) {
                if (error.Response != null) error.Response.Close();
            }
            if (stop.WaitHandle.WaitOne(120)) break;
        }
        return false;
    }

    async void Start(object sender, EventArgs args) {
        try {
            var ready = Task.Run(() => WaitForService(home.Port, closing.Token));
            string profile = Path.GetFullPath(Path.Combine(AppDomain.CurrentDomain.BaseDirectory,
                "..", ".work", "webview2", role));
            var env = await CoreWebView2Environment.CreateAsync(null, profile);
            if (IsDisposed) return;
            await view.EnsureCoreWebView2Async(env);
            if (IsDisposed) return;
            var core = view.CoreWebView2;
            core.Settings.AreBrowserAcceleratorKeysEnabled = false;
            core.Settings.IsZoomControlEnabled = false;
            core.Settings.AreHostObjectsAllowed = false;
            core.Settings.IsBuiltInErrorPageEnabled = false;
            ulong navigation = 0;
            core.NavigationStarting += (o,e) => {
                Uri target;
                e.Cancel = !Uri.TryCreate(e.Uri,UriKind.Absolute,out target)
                    || target.GetLeftPart(UriPartial.Authority) != home.GetLeftPart(UriPartial.Authority);
                if (!e.Cancel) navigation = e.NavigationId;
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
            core.DOMContentLoaded += (o,e) => {
                if (e.NavigationId != navigation || IsDisposed) return;
                status.Visible = false;
                view.Focus();
            };
            core.NavigationCompleted += (o,e) => {
                if (e.NavigationId != navigation || IsDisposed || (e.IsSuccess && e.HttpStatusCode < 400)) return;
                status.Text = "页面加载失败 " + home + "\n" +
                    (e.HttpStatusCode > 0 ? "HTTP " + e.HttpStatusCode : e.WebErrorStatus.ToString()) +
                    "。请检查 WSL 服务后重新打开窗口。";
                status.Visible = true;
            };
            if (!ready.IsCompleted) status.Text = "正在等待 WSL 服务 " + home;
            bool online = await ready;
            if (IsDisposed) return;
            if (!online) {
                status.Text = "未连接 " + home + "\n请检查对应的 WSL 服务和启动日志后重新打开窗口。";
                return;
            }
            status.Text = "正在加载 " + Text + " …";
            core.Navigate(home.AbsoluteUri);
        } catch (Exception error) {
            closing.Cancel();
            if (IsDisposed) return;
            status.Text = "无法载入 WebView2。可在浏览器打开 " + home + "\n" + error.Message;
        }
    }
}
