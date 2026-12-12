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

internal sealed class Desktop : Form
{
    readonly WebView2 pane = new WebView2();
    readonly bool test;
    readonly string profile;
    Process server;
    Uri origin;
    bool dirty, closing;
    int result;

    [STAThread]
    static int Main(string[] args)
    {
        bool smoke = args.Length == 1 && args[0] == "--smoke";
        bool first;
        using (var mutex = new Mutex(true, smoke ? null : "Local\\PiVErt-Desktop-" + System.Security.Principal.WindowsIdentity.GetCurrent().User.Value, out first))
        {
            if (!first)
            {
                MessageBox.Show("PiVErt est déjà ouvert. Ferme la fenêtre avant de changer de version.", "PiVErt");
                return 0;
            }
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            using (var app = new Desktop(smoke))
            {
                Application.Run(app);
                return app.result;
            }
        }
    }

    Desktop(bool smoke)
    {
        test = smoke;
        profile = test ? Path.Combine(Path.GetTempPath(), "PiVErt-test-" + Guid.NewGuid().ToString("N"))
            : Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "PiVErt");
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
            if (dirty && !test && e.CloseReason == CloseReason.UserClosing &&
                MessageBox.Show(this, "La carte contient des changements non enregistrés. Fermer sans enregistrer ?\nClose without saving the map?",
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
            web.NewWindowRequested += (s, e) => {
                e.Handled = true;
                Uri dest;
                if (!test && e.IsUserInitiated && Local(web.Source) &&
                    Uri.TryCreate(e.Uri, UriKind.Absolute, out dest) && dest.Scheme == "https" && dest.UserInfo.Length == 0)
                {
                    try { Process.Start(new ProcessStartInfo(dest.AbsoluteUri) { UseShellExecute = true }); }
                    catch { MessageBox.Show(this, "Impossible d’ouvrir le navigateur.", "PiVErt"); }
                }
            };
            web.WebMessageReceived += (s, e) => {
                if (!Local(e.Source)) return;
                if (e.WebMessageAsJson == "\"dirty\"") dirty = true;
                if (e.WebMessageAsJson == "\"saved\"") dirty = false;
            };
            web.Navigate(url);
            if (test)
            {
                result = 22;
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
