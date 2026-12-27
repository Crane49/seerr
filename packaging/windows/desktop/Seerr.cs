// Seerr desktop app for Windows: shows the local Seerr service in its own
// window and lives in the system tray.
//
// build.ps1 compiles this with the C# compiler that ships with Windows
// (.NET Framework 4.x), which only understands C# 5. Avoid newer syntax such
// as $"" strings, ?. and expression-bodied members.

using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net.Http;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using System.Xml.Linq;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;
using Microsoft.Win32;

[assembly: AssemblyTitle("Seerr")]
[assembly: AssemblyProduct("Seerr")]
[assembly: AssemblyDescription("Seerr desktop app")]
[assembly: AssemblyVersion("1.0.0.0")]

namespace SeerrDesktop
{
    internal static class Program
    {
        // Also set on the shortcuts in seerr.iss, so that a pinned shortcut and
        // the running window share one taskbar button.
        private const string AppUserModelId = "Seerr.Desktop";

        [STAThread]
        private static void Main(string[] args)
        {
            bool startInTray = Array.IndexOf(args, "--tray") >= 0;

            bool isFirst;
            using (new Mutex(true, @"Local\SeerrDesktop", out isFirst))
            using (var showSignal = new EventWaitHandle(false, EventResetMode.AutoReset, @"Local\SeerrDesktopShow"))
            {
                if (!isFirst)
                {
                    // Already running: ask that copy to show its window.
                    if (!startInTray)
                    {
                        NativeMethods.AllowSetForegroundWindow(NativeMethods.ASFW_ANY);
                        showSignal.Set();
                    }
                    return;
                }

                NativeMethods.SetCurrentProcessExplicitAppUserModelID(AppUserModelId);
                Application.EnableVisualStyles();
                Application.SetCompatibleTextRenderingDefault(false);
                Application.Run(new TrayContext(showSignal, startInTray));
            }
        }
    }

    internal static class Settings
    {
        private const string KeyPath = @"Software\Seerr\Desktop";
        private const string RunKeyPath = @"Software\Microsoft\Windows\CurrentVersion\Run";
        private const string RunValue = "Seerr";

        public static string Get(string name)
        {
            using (var key = Registry.CurrentUser.OpenSubKey(KeyPath))
            {
                return key == null ? null : key.GetValue(name) as string;
            }
        }

        public static void Set(string name, string value)
        {
            using (var key = Registry.CurrentUser.CreateSubKey(KeyPath))
            {
                key.SetValue(name, value);
            }
        }

        public static bool StartWithWindows
        {
            get
            {
                using (var key = Registry.CurrentUser.OpenSubKey(RunKeyPath))
                {
                    return key != null && key.GetValue(RunValue) != null;
                }
            }
            set
            {
                using (var key = Registry.CurrentUser.CreateSubKey(RunKeyPath))
                {
                    if (value) key.SetValue(RunValue, "\"" + Application.ExecutablePath + "\" --tray");
                    else key.DeleteValue(RunValue, false);
                }
            }
        }

        // The service definition next to this app says which port Seerr uses.
        public static Uri FindServer()
        {
            int port = 5055;
            try
            {
                string xml = Path.Combine(Application.StartupPath, @"..\seerr-service.xml");
                foreach (var env in XDocument.Load(xml).Root.Elements("env"))
                {
                    int configured;
                    if ((string)env.Attribute("name") == "PORT" && int.TryParse((string)env.Attribute("value"), out configured))
                    {
                        port = configured;
                    }
                }
            }
            catch (Exception)
            {
                // Missing or unreadable: use the default port.
            }
            return new Uri("http://localhost:" + port + "/");
        }
    }

    internal static class Shell
    {
        public static Icon LoadIcon(Size size)
        {
            using (var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("seerr.ico"))
            {
                return new Icon(stream, size);
            }
        }

        // Pages can ask for any link to be opened, so only hand web and mail
        // links to Windows. Anything else could start a program.
        public static void OpenInBrowser(string url)
        {
            Uri uri;
            if (!Uri.TryCreate(url, UriKind.Absolute, out uri)) return;
            if (uri.Scheme != Uri.UriSchemeHttp && uri.Scheme != Uri.UriSchemeHttps && uri.Scheme != Uri.UriSchemeMailto) return;
            try
            {
                Process.Start(new ProcessStartInfo(uri.AbsoluteUri) { UseShellExecute = true });
            }
            catch (System.ComponentModel.Win32Exception)
            {
                // No default browser, or the user dismissed the prompt.
            }
        }

        public static void StartService()
        {
            try
            {
                Process.Start(new ProcessStartInfo("sc.exe", "start Seerr")
                {
                    UseShellExecute = true,
                    Verb = "runas",
                    WindowStyle = ProcessWindowStyle.Hidden
                });
            }
            catch (System.ComponentModel.Win32Exception)
            {
                // The user declined the admin prompt.
            }
        }

        public static void UseDarkTitleBar(IntPtr window)
        {
            int enabled = 1;
            NativeMethods.DwmSetWindowAttribute(window, NativeMethods.DWMWA_USE_IMMERSIVE_DARK_MODE, ref enabled, sizeof(int));
        }
    }

    // Owns the tray icon and keeps the app alive while the window is hidden.
    internal sealed class TrayContext : ApplicationContext
    {
        private readonly NotifyIcon tray;
        private readonly MainWindow window;
        private readonly RegisteredWaitHandle showWait;

        public TrayContext(EventWaitHandle showSignal, bool startInTray)
        {
            var server = Settings.FindServer();
            window = new MainWindow(server);
            window.SentToTray += OnSentToTray;
            window.FormClosed += delegate { ExitThread(); };

            var open = new ToolStripMenuItem("Open Seerr", null, delegate { window.ShowFromTray(); });
            open.Font = new Font(open.Font, FontStyle.Bold);
            var startWithWindows = new ToolStripMenuItem("Start with Windows");
            startWithWindows.Click += delegate { Settings.StartWithWindows = !Settings.StartWithWindows; };

            var menu = new ContextMenuStrip();
            menu.Items.Add(open);
            menu.Items.Add("Requests", null, delegate { window.ShowPage("requests"); });
            menu.Items.Add("Open in browser", null, delegate { Shell.OpenInBrowser(server.AbsoluteUri); });
            menu.Items.Add(new ToolStripSeparator());
            menu.Items.Add(startWithWindows);
            menu.Items.Add(new ToolStripSeparator());
            menu.Items.Add("Quit", null, delegate { window.Quit(); });
            menu.Opening += delegate { startWithWindows.Checked = Settings.StartWithWindows; };

            tray = new NotifyIcon
            {
                Icon = Shell.LoadIcon(SystemInformation.SmallIconSize),
                Text = "Seerr",
                ContextMenuStrip = menu,
                Visible = true
            };
            tray.MouseClick += delegate(object sender, MouseEventArgs e)
            {
                if (e.Button == MouseButtons.Left) window.ShowFromTray();
            };
            tray.BalloonTipClicked += delegate { window.ShowFromTray(); };

            // Create the handle now so that BeginInvoke works while hidden.
            IntPtr handle = window.Handle;
            showWait = ThreadPool.RegisterWaitForSingleObject(
                showSignal,
                delegate { window.BeginInvoke(new Action(window.ShowFromTray)); },
                null,
                Timeout.Infinite,
                false);

            if (!startInTray) window.ShowFromTray();
        }

        private void OnSentToTray(object sender, EventArgs e)
        {
            // Explain where the window went, but only the first time.
            if (Settings.Get("TrayHintShown") != null) return;
            Settings.Set("TrayHintShown", "1");
            tray.ShowBalloonTip(5000, "Seerr is still running", "Click this icon to open it again, or right-click it to quit.", ToolTipIcon.None);
        }

        protected override void ExitThreadCore()
        {
            showWait.Unregister(null);
            tray.Visible = false;
            tray.Dispose();
            base.ExitThreadCore();
        }
    }

    internal sealed class MainWindow : Form
    {
        private static readonly Color Background = Color.FromArgb(17, 24, 39);
        private static readonly HttpClient Http = new HttpClient { Timeout = TimeSpan.FromSeconds(5) };

        private readonly Uri server;
        private readonly StatusPanel status = new StatusPanel(Background);
        private readonly System.Windows.Forms.Timer retry = new System.Windows.Forms.Timer { Interval = 2000 };

        private CoreWebView2Environment environment;
        private WebView2 web;
        private Uri pendingPage;
        private DateTime waitingSince;
        private bool checking;
        private bool loaded;
        private bool quitting;

        public event EventHandler SentToTray;

        public MainWindow(Uri server)
        {
            this.server = server;
            pendingPage = server;

            Text = "Seerr";
            BackColor = Background;
            Icon = Shell.LoadIcon(SystemInformation.IconSize);
            AutoScaleMode = AutoScaleMode.Dpi;
            MinimumSize = new Size(400, 500);
            RestorePlacement();

            Controls.Add(status);
            retry.Tick += async delegate { await CheckServer(); };
        }

        // --- Tray and window buttons -------------------------------------------

        public void ShowFromTray()
        {
            if (!Visible) Show();
            if (WindowState == FormWindowState.Minimized) NativeMethods.ShowWindow(Handle, NativeMethods.SW_RESTORE);
            Activate();
            NativeMethods.SetForegroundWindow(Handle);

            if (web == null) StartBrowser();
            else if (web.CoreWebView2 != null) web.CoreWebView2.MemoryUsageTargetLevel = CoreWebView2MemoryUsageTargetLevel.Normal;
        }

        public void ShowPage(string path)
        {
            pendingPage = new Uri(server, path);
            if (loaded) web.CoreWebView2.Navigate(pendingPage.AbsoluteUri);
            ShowFromTray();
        }

        public void Quit()
        {
            quitting = true;
            Close();
        }

        private void SendToTray()
        {
            SavePlacement();
            Hide();
            if (web != null && web.CoreWebView2 != null) web.CoreWebView2.MemoryUsageTargetLevel = CoreWebView2MemoryUsageTargetLevel.Low;
            if (SentToTray != null) SentToTray(this, EventArgs.Empty);
        }

        protected override void WndProc(ref Message m)
        {
            // The minimize button (or a click on the taskbar button) hides the
            // window. Win+D doesn't send this, so "show desktop" still works.
            if (m.Msg == NativeMethods.WM_SYSCOMMAND && (m.WParam.ToInt64() & 0xFFF0) == NativeMethods.SC_MINIMIZE)
            {
                SendToTray();
                return;
            }
            base.WndProc(ref m);
        }

        protected override void OnFormClosing(FormClosingEventArgs e)
        {
            if (e.CloseReason == CloseReason.UserClosing && !quitting)
            {
                e.Cancel = true;
                SendToTray();
            }
            else
            {
                SavePlacement();
            }
            base.OnFormClosing(e);
        }

        protected override void OnHandleCreated(EventArgs e)
        {
            base.OnHandleCreated(e);
            Shell.UseDarkTitleBar(Handle);
        }

        private void SavePlacement()
        {
            if (!Visible) return;
            var bounds = WindowState == FormWindowState.Normal ? Bounds : RestoreBounds;
            Settings.Set("Bounds", new RectangleConverter().ConvertToInvariantString(bounds));
            // Keep the last choice if the window is minimized right now.
            if (WindowState != FormWindowState.Minimized)
            {
                Settings.Set("Maximized", WindowState == FormWindowState.Maximized ? "1" : "0");
            }
        }

        private void RestorePlacement()
        {
            var area = Screen.PrimaryScreen.WorkingArea;
            StartPosition = FormStartPosition.Manual;
            var size = new Size(Math.Min(1400, area.Width * 9 / 10), Math.Min(900, area.Height * 9 / 10));
            Bounds = new Rectangle(area.X + (area.Width - size.Width) / 2, area.Y + (area.Height - size.Height) / 2, size.Width, size.Height);

            string saved = Settings.Get("Bounds");
            if (saved != null)
            {
                try
                {
                    var bounds = (Rectangle)new RectangleConverter().ConvertFromInvariantString(saved);
                    // Ignore a position on a monitor that is no longer connected.
                    var titleBar = new Rectangle(bounds.X, bounds.Y, bounds.Width, 40);
                    foreach (var screen in Screen.AllScreens)
                    {
                        var visible = Rectangle.Intersect(screen.WorkingArea, titleBar);
                        if (visible.Width >= 100 && visible.Height >= 20) { Bounds = bounds; break; }
                    }
                }
                catch (Exception)
                {
                    // Not a valid rectangle: keep the default.
                }
            }
            if (Settings.Get("Maximized") == "1") WindowState = FormWindowState.Maximized;
        }

        // --- Browser -------------------------------------------------------------

        private async void StartBrowser()
        {
            loaded = false;
            var view = new WebView2 { Dock = DockStyle.Fill, DefaultBackgroundColor = Background };
            web = view;
            Controls.Add(view);
            ShowWaiting();
            try
            {
                if (environment == null)
                {
                    string profile = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), @"Seerr\Desktop");
                    environment = await CoreWebView2Environment.CreateAsync(null, profile);
                }
                await view.EnsureCoreWebView2Async(environment);
            }
            catch (WebView2RuntimeNotFoundException)
            {
                DropBrowser(view);
                status.ShowMessage("Seerr needs the Microsoft Edge WebView2 Runtime, which is missing on this PC. Install it, then open Seerr again.", "Get WebView2",
                    delegate { Shell.OpenInBrowser("https://go.microsoft.com/fwlink/p/?LinkId=2124703"); });
                return;
            }
            catch (Exception ex)
            {
                DropBrowser(view);
                if (quitting || IsDisposed) return;
                status.ShowMessage("Seerr's window could not start.\n" + ex.Message, "Try again", StartBrowser);
                return;
            }

            var core = view.CoreWebView2;
            core.Settings.IsStatusBarEnabled = false;
            core.DocumentTitleChanged += delegate { Text = !loaded || string.IsNullOrEmpty(core.DocumentTitle) ? "Seerr" : core.DocumentTitle; };
            core.NewWindowRequested += OnNewWindowRequested;
            core.NavigationStarting += OnNavigationStarting;
            core.ContentLoading += OnContentLoading;
            core.NavigationCompleted += OnNavigationCompleted;
            core.ProcessFailed += OnProcessFailed;
            await CheckServer();
        }

        private void DropBrowser(WebView2 view)
        {
            retry.Stop();
            Controls.Remove(view);
            view.Dispose();
            if (web == view) web = null;
            loaded = false;
            environment = null;
        }

        // Waits until Seerr answers, then opens the page. The service can take
        // a few minutes to come up after Windows starts.
        private async Task CheckServer()
        {
            if (checking || loaded || web == null || web.CoreWebView2 == null) return;
            checking = true;
            bool ready = false;
            try
            {
                using (var response = await Http.GetAsync(new Uri(server, "api/v1/status")))
                {
                    ready = (int)response.StatusCode < 500;
                }
            }
            catch (HttpRequestException) { }
            catch (TaskCanceledException) { }
            checking = false;

            if (web == null || web.CoreWebView2 == null) return;
            if (ready)
            {
                retry.Stop();
                loaded = true;
                web.CoreWebView2.Navigate(pendingPage.AbsoluteUri);
            }
            else if (DateTime.UtcNow - waitingSince > TimeSpan.FromSeconds(30))
            {
                status.ShowMessage("Seerr isn't answering. Its Windows service may be stopped.", "Start Seerr", Shell.StartService);
            }
        }

        private void ShowWaiting()
        {
            loaded = false;
            waitingSince = DateTime.UtcNow;
            Text = "Seerr";
            status.ShowMessage("Starting Seerr...", null, null);
            // Cover the page instead of hiding it: a hidden WebView2 may never
            // finish starting.
            status.BringToFront();
            retry.Start();
        }

        private void OnContentLoading(object sender, CoreWebView2ContentLoadingEventArgs e)
        {
            // Seerr went away, for example because it is being upgraded, and the
            // browser is about to show its own "can't reach this page".
            if (e.IsErrorPage) ShowWaiting();
        }

        private void OnNavigationCompleted(object sender, CoreWebView2NavigationCompletedEventArgs e)
        {
            if (!loaded) return;
            pendingPage = server;
            web.BringToFront();
            if (Visible) web.Focus();
        }

        private void OnNavigationStarting(object sender, CoreWebView2NavigationStartingEventArgs e)
        {
            // There is no back button here, so other sites open in the browser.
            if (IsSeerr(e.Uri) || !IsWeb(e.Uri)) return;
            e.Cancel = true;
            Shell.OpenInBrowser(e.Uri);
        }

        private async void OnNewWindowRequested(object sender, CoreWebView2NewWindowRequestedEventArgs e)
        {
            // Sign-in pop-ups must stay connected to the page that opened them.
            // They ask for a size, or start on a Seerr page. Other links are
            // ordinary "open in a new tab" links and go to the browser.
            if (!e.WindowFeatures.HasSize && !IsSeerr(e.Uri))
            {
                e.Handled = true;
                Shell.OpenInBrowser(e.Uri);
                return;
            }

            var deferral = e.GetDeferral();
            e.Handled = true;
            try
            {
                var popup = new PopupWindow(this, Background, e.WindowFeatures);
                popup.Show(this);
                await popup.Web.EnsureCoreWebView2Async(environment);
                popup.Attach();
                popup.Web.CoreWebView2.NewWindowRequested += OnNewWindowRequested;
                e.NewWindow = popup.Web.CoreWebView2;
            }
            catch (Exception ex)
            {
                // Closed before it finished opening, or the browser failed.
                Trace.WriteLine(ex);
            }
            finally
            {
                deferral.Complete();
            }
        }

        private void OnProcessFailed(object sender, CoreWebView2ProcessFailedEventArgs e)
        {
            if (e.ProcessFailedKind == CoreWebView2ProcessFailedKind.BrowserProcessExited)
            {
                // Can't dispose the control from inside its own event.
                BeginInvoke(new Action(delegate
                {
                    DropBrowser(web);
                    if (Visible) StartBrowser();
                }));
            }
            else if (e.ProcessFailedKind == CoreWebView2ProcessFailedKind.RenderProcessExited)
            {
                web.CoreWebView2.Reload();
            }
        }

        private bool IsSeerr(string url)
        {
            Uri uri;
            return Uri.TryCreate(url, UriKind.Absolute, out uri) && uri.GetLeftPart(UriPartial.Authority) == server.GetLeftPart(UriPartial.Authority);
        }

        private static bool IsWeb(string url)
        {
            Uri uri;
            return Uri.TryCreate(url, UriKind.Absolute, out uri) && (uri.Scheme == Uri.UriSchemeHttp || uri.Scheme == Uri.UriSchemeHttps);
        }
    }

    // A window opened by a page, such as Plex sign-in.
    internal sealed class PopupWindow : Form
    {
        public readonly WebView2 Web;

        public PopupWindow(Form owner, Color background, CoreWebView2WindowFeatures features)
        {
            Text = "Seerr";
            Icon = owner.Icon;
            BackColor = background;
            ShowInTaskbar = false;
            MinimizeBox = false;
            StartPosition = FormStartPosition.Manual;
            float scale = owner.DeviceDpi / 96f;
            int width = features.HasSize ? (int)features.Width : 1000;
            int height = features.HasSize ? (int)features.Height : 750;
            ClientSize = new Size((int)(Math.Max(width, 300) * scale), (int)(Math.Max(height, 300) * scale));

            // Center on the window that opened it, but never larger than the screen.
            var area = Screen.FromControl(owner).WorkingArea;
            Size = new Size(Math.Min(Width, area.Width), Math.Min(Height, area.Height));
            Location = new Point(
                Math.Max(area.Left, Math.Min(owner.Left + (owner.Width - Width) / 2, area.Right - Width)),
                Math.Max(area.Top, Math.Min(owner.Top + (owner.Height - Height) / 2, area.Bottom - Height)));
            Web = new WebView2 { Dock = DockStyle.Fill, DefaultBackgroundColor = background };
            Controls.Add(Web);
        }

        public void Attach()
        {
            var core = Web.CoreWebView2;
            core.Settings.IsStatusBarEnabled = false;
            core.DocumentTitleChanged += delegate { Text = core.DocumentTitle; };
            core.WindowCloseRequested += delegate { Close(); };
        }

        protected override void OnHandleCreated(EventArgs e)
        {
            base.OnHandleCreated(e);
            Shell.UseDarkTitleBar(Handle);
        }
    }

    // Logo, message and optional button, shown while Seerr isn't available.
    internal sealed class StatusPanel : TableLayoutPanel
    {
        private readonly Label message;
        private readonly Button button;
        private Action action;

        public StatusPanel(Color background)
        {
            Dock = DockStyle.Fill;
            BackColor = background;
            ColumnCount = 1;
            RowCount = 5;
            ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
            RowStyles.Add(new RowStyle(SizeType.Percent, 50));
            RowStyles.Add(new RowStyle(SizeType.AutoSize));
            RowStyles.Add(new RowStyle(SizeType.AutoSize));
            RowStyles.Add(new RowStyle(SizeType.AutoSize));
            RowStyles.Add(new RowStyle(SizeType.Percent, 50));

            var logo = new PictureBox
            {
                Image = DrawLogo(64, background),
                SizeMode = PictureBoxSizeMode.AutoSize,
                Anchor = AnchorStyles.None
            };
            message = new Label
            {
                AutoSize = true,
                Anchor = AnchorStyles.None,
                ForeColor = Color.FromArgb(229, 231, 235),
                Font = new Font("Segoe UI", 11f),
                TextAlign = ContentAlignment.MiddleCenter,
                MaximumSize = new Size(480, 0),
                Margin = new Padding(12, 20, 12, 16)
            };
            button = new Button
            {
                AutoSize = true,
                Anchor = AnchorStyles.None,
                FlatStyle = FlatStyle.Flat,
                BackColor = Color.FromArgb(79, 70, 229),
                ForeColor = Color.White,
                Font = new Font("Segoe UI", 10f),
                Padding = new Padding(12, 4, 12, 4),
                Visible = false
            };
            button.FlatAppearance.BorderSize = 0;
            button.Click += delegate { if (action != null) action(); };

            Controls.Add(logo, 0, 1);
            Controls.Add(message, 0, 2);
            Controls.Add(button, 0, 3);
        }

        // Icon.ToBitmap() turns the PNG images in seerr.ico into noise, so have
        // Windows draw the icon instead.
        private static Bitmap DrawLogo(int size, Color background)
        {
            var bitmap = new Bitmap(size, size);
            using (var icon = Shell.LoadIcon(new Size(size, size)))
            using (var graphics = Graphics.FromImage(bitmap))
            {
                graphics.Clear(background);
                graphics.DrawIcon(icon, new Rectangle(0, 0, size, size));
            }
            return bitmap;
        }

        public void ShowMessage(string text, string buttonText, Action onClick)
        {
            message.Text = text;
            action = onClick;
            button.Text = buttonText ?? "";
            button.Visible = buttonText != null;
        }
    }

    internal static class NativeMethods
    {
        public const int WM_SYSCOMMAND = 0x0112;
        public const int SC_MINIMIZE = 0xF020;
        public const int SW_RESTORE = 9;
        public const int ASFW_ANY = -1;
        public const int DWMWA_USE_IMMERSIVE_DARK_MODE = 20;

        [DllImport("user32.dll")]
        public static extern bool ShowWindow(IntPtr window, int command);

        [DllImport("user32.dll")]
        public static extern bool SetForegroundWindow(IntPtr window);

        [DllImport("user32.dll")]
        public static extern bool AllowSetForegroundWindow(int processId);

        [DllImport("dwmapi.dll")]
        public static extern int DwmSetWindowAttribute(IntPtr window, int attribute, ref int value, int size);

        [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
        public static extern int SetCurrentProcessExplicitAppUserModelID(string id);
    }
}
