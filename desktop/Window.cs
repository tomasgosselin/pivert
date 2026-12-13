// .NET Framework 4.8 + Evergreen WebView2, x64. No native command bridge.
using System;
using System.IO;
using System.Diagnostics;
using System.Drawing;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using System.Text.RegularExpressions;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

internal sealed partial class Desktop : Form
{
    readonly WebView2 pane = new WebView2();
    readonly bool test;
    readonly string profile;
    Process server;
    Uri origin;
    bool dirty, editing, closing;
    int result;

    [STAThread]
    static int Main(string[] args)
    {
        bool smoke = args.Length == 1 && args[0] == "--smoke";
        bool first;
        string restart = null;
        int code;
        using (var mutex = new Mutex(true, smoke ? null : "Local\\PiVErt-Desktop-" + System.Security.Principal.WindowsIdentity.GetCurrent().User.Value, out first))
        {
            if (!first)
            {
                MessageBox.Show("PiVErt est déjà ouvert. Ferme la fenêtre avant de changer de version.", "PiVErt");
                return 0;
            }
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            using (var app = new Desktop(smoke, args.Length == 1 && args[0] == "--installed"))
            {
                Application.Run(app);
                code = app.result;
                if (app.pending != null) restart = app.pending.Install();
            }
            mutex.ReleaseMutex();
        }
        if (restart != null) Restart(restart);
        return code;
    }

    Desktop(bool smoke, bool fromInstaller)
    {
        test = smoke;
        profile = test ? Path.Combine(Path.GetTempPath(), "PiVErt-test-" + Guid.NewGuid().ToString("N"))
            : Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "PiVErt");
        if (fromInstaller && IsInstalled(profile)) updates = Path.Combine(profile, "Updates");
        Text = "PiVErt";
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        StartPosition = FormStartPosition.CenterScreen;
        MinimumSize = new Size(820, 560);
        var screen = Screen.PrimaryScreen.WorkingArea;
        Size = new Size(Math.Min(screen.Width, 1440), Math.Min(screen.Height, 960));
        BackColor = Color.FromArgb(11, 18, 22);
        if (test) { Opacity = 0; ShowInTaskbar = false; result = 21; }
        pane.Dock = DockStyle.Fill;
        pane.DefaultBackgroundColor = BackColor;
        Controls.Add(pane);
        Shown += Start;
        FormClosing += (s, e) => {
            if ((dirty || editing) && !test && e.CloseReason == CloseReason.UserClosing &&
                MessageBox.Show(this, "Des modifications ne sont pas enregistrées. Fermer sans enregistrer ?\nClose without saving changes?",
                    "PiVErt", MessageBoxButtons.YesNo, MessageBoxIcon.Warning, MessageBoxDefaultButton.Button2) != DialogResult.Yes)
                e.Cancel = true;
            else closing = true;
        };
        FormClosed += (s, e) => {
            if (server == null) return;
            try {
                server.StandardInput.Close();
                if (!server.WaitForExit(4500)) server.Kill();
            } catch (InvalidOperationException) {} catch (IOException) {}
            server.Dispose();
        };
    }

    bool Local(string address)
    {
        Uri value;
        return Uri.TryCreate(address, UriKind.Absolute, out value)
            && value.GetLeftPart(UriPartial.Authority) == origin.GetLeftPart(UriPartial.Authority)
            && value.AbsolutePath == "/";
    }

    static bool ConsoleLink(Uri dest)
    {
        if (AdminLink(dest)) return true;
        return dest.Scheme == "https" && dest.UserInfo.Length == 0 && dest.AbsolutePath == "/"
            && dest.Fragment == "#pivert-console"
            && Regex.IsMatch(dest.Query, @"^\?console=(shell&xtermjs=1&node=[A-Za-z0-9._-]{1,100}|(lxc&xtermjs|kvm&novnc)=1&node=[A-Za-z0-9._-]{1,100}&vmid=[1-9]\d{2,8})$");
    }

    static bool AdminLink(Uri dest)
    {
        return dest.Scheme == "https" && dest.UserInfo.Length == 0 && dest.AbsolutePath == "/" && dest.Query.Length == 0
            && Regex.IsMatch(dest.Fragment, @"^#pivert-admin-(node-[a-zA-Z0-9][a-zA-Z0-9_.-]{0,99}|(lxc|qemu)-[1-9][0-9]{2,8})$");
    }

    // The remote UI gets an InPrivate profile, separate from PiVErt's local
    // page. No host bridge, injected login, or certificate exceptions.
    async Task OpenConsole(Uri dest, CoreWebView2Environment env)
    {
        var authority = dest.GetLeftPart(UriPartial.Authority);
        var url = dest.GetLeftPart(UriPartial.Query);
        bool admin = AdminLink(dest);
        if (admin) {
            string[] resource = dest.Fragment.Substring("#pivert-admin-".Length).Split(new char[] {'-'}, 2);
            url = authority + "/#v1:0:=" + resource[0] + "%2F" + resource[1] + ":4:::::::";
        }
        var window = new Form {
            Text = "PiVErt · Proxmox VE · " + authority, Icon = Icon,
            StartPosition = FormStartPosition.CenterParent, Size = Size, MinimumSize = new Size(640, 440)
        };
        var view = new WebView2 { Dock = DockStyle.Fill, DefaultBackgroundColor = BackColor };
        var bar = new ToolStrip { GripStyle = ToolStripGripStyle.Hidden, Dock = DockStyle.Top };
        bar.Items.Add(new ToolStripLabel(authority));
        window.Controls.Add(view);
        window.Controls.Add(bar);
        if (test) { window.Opacity = 0; window.ShowInTaskbar = false; }
        window.Show(this);
        try {
            var options = env.CreateCoreWebView2ControllerOptions();
            options.ProfileName = "Proxmox";
            options.IsInPrivateModeEnabled = true;
            await view.EnsureCoreWebView2Async(env, options);
            if (window.IsDisposed || closing) return;
            var web = view.CoreWebView2;
            web.Settings.IsWebMessageEnabled = false;
            web.Settings.AreHostObjectsAllowed = false;
            web.Settings.IsPasswordAutosaveEnabled = false;
            web.Settings.IsGeneralAutofillEnabled = false;
            web.Settings.AreDevToolsEnabled = false;
            web.Settings.AreBrowserAcceleratorKeysEnabled = false;
            web.NewWindowRequested += (s, e) => e.Handled = true;
            web.DownloadStarting += (s, e) => e.Cancel = true;
            EventHandler<CoreWebView2NavigationStartingEventArgs> restrict = (s, e) => {
                Uri target;
                if (!Uri.TryCreate(e.Uri, UriKind.Absolute, out target) || target.UserInfo.Length != 0 ||
                    target.GetLeftPart(UriPartial.Authority) != authority) e.Cancel = true;
            };
            web.NavigationStarting += restrict;
            web.FrameNavigationStarting += restrict;
            bar.Items.Add(new ToolStripSeparator());
            bar.Items.Add("Proxmox VE", null, (s, e) => web.Navigate(authority + "/"));
            bar.Items.Add(admin ? "PiVErt · " + dest.Fragment.Substring("#pivert-admin-".Length) : "Console", null, (s, e) => web.Navigate(url));
            bar.Items.Add("↻", null, (s, e) => web.Reload());
            if (test) {
                if (!web.Profile.IsInPrivateModeEnabled) throw new InvalidOperationException();
                window.Close();
                return;
            }
            web.Navigate(url);
        } catch {
            if (!window.IsDisposed) window.Close();
            if (test) throw;
            if (!closing) MessageBox.Show(this, "Console indisponible. Utilise le navigateur.\nConsole unavailable. Use the browser.", "PiVErt");
        }
    }

    async void Start(object sender, EventArgs args)
    {
        try
        {
            string dir = AppDomain.CurrentDomain.BaseDirectory;
            Directory.CreateDirectory(profile);
            var info = new ProcessStartInfo(Path.Combine(dir,"node.exe"),"server/index.mjs --desktop");
            info.WorkingDirectory = dir;
            info.UseShellExecute = false;
            info.CreateNoWindow = true;
            info.RedirectStandardInput = info.RedirectStandardOutput = info.RedirectStandardError = true;
            info.EnvironmentVariables["PVE_MANAGER_PORT"] = test ? "0" : "4312";
            info.EnvironmentVariables.Remove("PIVERT_DESKTOP_UPDATE_DIR");
            if (updates != null) info.EnvironmentVariables["PIVERT_DESKTOP_UPDATE_DIR"] = updates;
            if (test)
            {
                foreach (string k in new System.Collections.ArrayList(info.EnvironmentVariables.Keys))
                    if (k.StartsWith("PIVERT_")) info.EnvironmentVariables.Remove(k);
                info.EnvironmentVariables["PIVERT_DATA_DIR"] = Path.Combine(profile, "test-data");
            }
            server = Process.Start(info);
            server.BeginErrorReadLine();
            var first = server.StandardOutput.ReadLineAsync();
            if (await Task.WhenAny(first, Task.Delay(18000)) != first) throw new TimeoutException();
            string url = await first;
            if (closing) return;
            if (!Regex.IsMatch(url ?? "", @"^http://127\.0\.0\.1:\d{1,5}/#home\?ssh=[\w-]{43}$"))
                throw new InvalidDataException();
            origin = new Uri(url);
            var env = await CoreWebView2Environment.CreateAsync(null, Path.Combine(profile, "WebView2"));
            if (closing) return;
            await pane.EnsureCoreWebView2Async(env);
            if (closing) return;
            var web = pane.CoreWebView2;
            web.Settings.AreHostObjectsAllowed = false;
            web.Settings.AreDevToolsEnabled = false;
            web.Settings.IsPasswordAutosaveEnabled = false;
            web.Settings.IsGeneralAutofillEnabled = false;
            web.Settings.IsStatusBarEnabled = false;
            web.Settings.IsSwipeNavigationEnabled = false;
            web.Settings.AreDefaultContextMenusEnabled = false;
            web.Settings.AreBrowserAcceleratorKeysEnabled = false;
            web.NavigationStarting += (s, e) => { if (!Local(e.Uri)) e.Cancel = true; };
            web.FrameNavigationStarting += (s, e) => e.Cancel = true;
            web.NewWindowRequested += async (s, e) => {
                e.Handled = true;
                Uri dest;
                if (!test && e.IsUserInitiated && Local(web.Source) &&
                    Uri.TryCreate(e.Uri, UriKind.Absolute, out dest) && dest.Scheme == "https" && dest.UserInfo.Length == 0)
                {
                    if (ConsoleLink(dest)) {
                        await OpenConsole(dest, env);
                        return;
                    }
                    try { Process.Start(new ProcessStartInfo(dest.AbsoluteUri) { UseShellExecute = true }); }
                    catch { MessageBox.Show(this, "Impossible d’ouvrir le navigateur.", "PiVErt"); }
                }
            };
            web.WebMessageReceived += (s, e) => {
                if (!Local(e.Source)) return;
                if (e.WebMessageAsJson == "\"dirty\"") dirty = true;
                if (e.WebMessageAsJson == "\"saved\"") dirty = false;
                if (e.WebMessageAsJson == "\"compose-dirty\"") editing = true;
                if (e.WebMessageAsJson == "\"compose-clean\"") editing = false;
                if (updates != null && !closing && !updating && Local(web.Source) && new Uri(web.Source).Fragment == "#updates")
                {
                    var request = Regex.Match(e.WebMessageAsJson, "^\"update:(v?[0-9]+\\.[0-9]+\\.[0-9]+):([a-f0-9]{64})\"$");
                    if (request.Success)
                        BeginInvoke(new Action(() => PrepareUpdate(request.Groups[1].Value, request.Groups[2].Value)));
                }
            };
            web.Navigate(url);
            if (test)
            {
                result = 22;
                var mock = new Uri("https://pve.example.invalid:8006/?console=kvm&novnc=1&node=lab&vmid=150#pivert-console");
                if (!ConsoleLink(mock)) throw new InvalidDataException();
                if (!ConsoleLink(new Uri("https://pve.example.invalid:8006/#pivert-admin-node-pve-lab")) ||
                    !AdminLink(new Uri("https://pve.example.invalid:8006/#pivert-admin-lxc-121")) ||
                    AdminLink(new Uri("https://pve.example.invalid:8006/?bad#pivert-admin-qemu-150"))) throw new InvalidDataException();
                await OpenConsole(mock, env);
                for (int i = 0; i < 120; i++)
                {
                    await Task.Delay(200);
                    if (closing) return;
                    if (web.Source == "about:blank" || !Local(web.Source)) continue;
                    if (await web.ExecuteScriptAsync("!!document.querySelector('aside nav button') && !location.hash.includes('ssh=')") != "true") continue;
                    await web.ExecuteScriptAsync("location.hash='opnsense'");
                    for (int j = 0; j < 50; j++)
                    {
                        await Task.Delay(150);
                        if (await web.ExecuteScriptAsync("!!document.querySelector('input[name=password]')") == "true")
                        {
                            result = 0;
                            break;
                        }
                    }
                    break;
                }
                Close();
            }
            else
            {
                server.EnableRaisingEvents = true;
                server.Exited += (s,e) => {
                    if (closing || !IsHandleCreated) return;
                    BeginInvoke(new Action(() => {
                        if (!closing) MessageBox.Show(this, "Le serveur local s’est arrêté. Relance PiVErt.", "PiVErt");
                    }));
                };
            }
        }
        catch (Exception ex)
        {
            if (closing) return;
            result = 23;
            if (!test)
                MessageBox.Show("PiVErt n’a pas pu démarrer. Vérifie Microsoft Edge WebView2, le dossier de données et les réglages du mode personnel.\n" + ex.GetType().Name,
                    "PiVErt", MessageBoxButtons.OK, MessageBoxIcon.Error);
            Close();
        }
    }
}
