# =============================================================================
# Fixture.ps1: janela de teste do WinCtl (WPF puro, assemblies do .NET Framework assinados pela Microsoft).
# É a "área segura" dos testes: todo clique, tecla e texto dos testes automatizados cai aqui.
# WPF foi escolhido porque expõe a UI Automation completa (AutomationId, Invoke, Toggle, Value...),
# ao contrário do WinForms legado, que aparece como "Pane" genérico.
# Cada evento recebido é gravado em um arquivo JSON por linha (LogPath), para que o teste
# confirme o efeito real, independentemente da UI Automation.
# =============================================================================
param(
  [Parameter(Mandatory = $true)][string]$LogPath,
  [int]$X = 200,
  [int]$Y = 100
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName PresentationFramework, PresentationCore, WindowsBase, System.Windows.Forms

# Mesmos pixels físicos usados pelo servidor (DPI aware).
try {
  $asm = [System.Windows.Forms.Form].Assembly
  $t = $asm.GetType('System.Windows.Forms.SafeNativeMethods')
  $m = $t.GetMethods([Reflection.BindingFlags]'NonPublic,Public,Static') | Where-Object { $_.Name -eq 'SetProcessDPIAware' } | Select-Object -First 1
  $null = $m.Invoke($null, @())
} catch { }

$script:Utf8NoBom = New-Object System.Text.UTF8Encoding($false)
function Write-FixtureLog([string]$type, $data) {
  $o = [ordered]@{ ts = (Get-Date).ToString('o'); type = $type }
  if ($null -ne $data) { foreach ($k in $data.Keys) { $o[$k] = $data[$k] } }
  $line = ($o | ConvertTo-Json -Compress) + "`n"
  for ($i = 0; $i -lt 5; $i++) {
    try { [System.IO.File]::AppendAllText($LogPath, $line, $script:Utf8NoBom); break } catch { Start-Sleep -Milliseconds 30 }
  }
}

$xaml = @'
<Window xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation"
        xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml"
        Title="WinCtl Fixture" Width="620" Height="540" Topmost="True" Background="White"
        WindowStartupLocation="Manual" AutomationProperties.AutomationId="frmFixture">
  <DockPanel>
    <Menu DockPanel.Dock="Top" AutomationProperties.AutomationId="mnuPrincipal">
      <MenuItem x:Name="mnuArquivo" Header="_Arquivo" AutomationProperties.AutomationId="mnuArquivo">
        <MenuItem x:Name="mnuItemTeste" Header="Item de teste" AutomationProperties.AutomationId="mnuItemTeste"/>
      </MenuItem>
    </Menu>
    <Canvas>
      <TextBlock x:Name="lblStatus" Canvas.Left="20" Canvas.Top="12" Width="540" Text="pronto" AutomationProperties.AutomationId="lblStatus"/>
      <TextBox x:Name="txtInput" Canvas.Left="20" Canvas.Top="40" Width="360" Height="28" VerticalContentAlignment="Center"
               AutomationProperties.AutomationId="txtInput" AutomationProperties.Name="Campo de texto"/>
      <Button x:Name="btnClicar" Content="Clicar" Canvas.Left="400" Canvas.Top="38" Width="150" Height="32"
              AutomationProperties.AutomationId="btnClicar" AutomationProperties.Name="Clicar"/>
      <CheckBox x:Name="chkOpcao" Content="Opção ativa" Canvas.Left="20" Canvas.Top="88"
                AutomationProperties.AutomationId="chkOpcao" AutomationProperties.Name="Opção ativa"/>
      <ComboBox x:Name="cmbCor" Canvas.Left="240" Canvas.Top="84" Width="200" Height="28" AutomationProperties.AutomationId="cmbCor" AutomationProperties.Name="Cor">
        <ComboBoxItem Content="Vermelho"/>
        <ComboBoxItem Content="Verde"/>
        <ComboBoxItem Content="Azul"/>
      </ComboBox>
      <ListBox x:Name="lstItens" Canvas.Left="20" Canvas.Top="130" Width="200" Height="110" AutomationProperties.AutomationId="lstItens" AutomationProperties.Name="Itens">
        <ListBoxItem Content="Item um"/>
        <ListBoxItem Content="Item dois"/>
        <ListBoxItem Content="Item três"/>
      </ListBox>
      <Button x:Name="areaMouse" Canvas.Left="240" Canvas.Top="130" Width="320" Height="110" Background="LightSteelBlue"
              BorderThickness="0" Focusable="False" Content="área de teste do mouse"
              AutomationProperties.AutomationId="areaMouse" AutomationProperties.Name="Área de teste do mouse"/>
      <TabControl x:Name="tabs" Canvas.Left="20" Canvas.Top="260" Width="540" Height="120" AutomationProperties.AutomationId="tabPrincipal">
        <TabItem Header="Aba um" AutomationProperties.AutomationId="tabUm"><TextBlock Text="Conteúdo da aba um" Margin="8"/></TabItem>
        <TabItem Header="Aba dois" AutomationProperties.AutomationId="tabDois"><TextBlock Text="Conteúdo da aba dois" Margin="8"/></TabItem>
      </TabControl>
      <TextBlock Canvas.Left="20" Canvas.Top="400" Width="540" Text="Janela de teste do WinCtl. Pode ser fechada com segurança." AutomationProperties.AutomationId="lblInfo"/>
    </Canvas>
  </DockPanel>
</Window>
'@

$win = [System.Windows.Markup.XamlReader]::Parse($xaml)
$win.Left = $X
$win.Top = $Y
$txt = $win.FindName('txtInput'); $btn = $win.FindName('btnClicar'); $chk = $win.FindName('chkOpcao')
$cmb = $win.FindName('cmbCor'); $lst = $win.FindName('lstItens'); $area = $win.FindName('areaMouse')
$lbl = $win.FindName('lblStatus'); $mnu = $win.FindName('mnuItemTeste'); $tabs = $win.FindName('tabs')
$script:clicks = 0

$txt.Add_TextChanged({ Write-FixtureLog 'text_changed' @{ text = $txt.Text } })
$btn.Add_Click({
  $script:clicks++
  $lbl.Text = "clicado $($script:clicks)"
  Write-FixtureLog 'button_click' @{ count = $script:clicks }
})
$chk.Add_Checked({ Write-FixtureLog 'checkbox' @{ checked = $true } })
$chk.Add_Unchecked({ Write-FixtureLog 'checkbox' @{ checked = $false } })
$cmb.Add_SelectionChanged({
  $sel = ''
  if ($null -ne $cmb.SelectedItem) { $sel = [string]$cmb.SelectedItem.Content }
  Write-FixtureLog 'combo' @{ selected = $sel }
})
$lst.Add_SelectionChanged({
  $sel = ''
  if ($null -ne $lst.SelectedItem) { $sel = [string]$lst.SelectedItem.Content }
  Write-FixtureLog 'list' @{ selected = $sel }
})
$tabs.Add_SelectionChanged({
  if ($_.OriginalSource -eq $tabs) { Write-FixtureLog 'tab' @{ selected = [string]$tabs.SelectedItem.Header } }
})
$mnu.Add_Click({ Write-FixtureLog 'menu_click' @{ item = 'mnuItemTeste' } })
$area.Add_PreviewMouseDown({
  param($s, $e)
  $p = $e.GetPosition($area)
  Write-FixtureLog 'mouse_down' @{ x = [int]$p.X; y = [int]$p.Y; button = $e.ChangedButton.ToString(); clicks = $e.ClickCount }
})
$area.Add_PreviewMouseUp({
  param($s, $e)
  $p = $e.GetPosition($area)
  Write-FixtureLog 'mouse_up' @{ x = [int]$p.X; y = [int]$p.Y; button = $e.ChangedButton.ToString() }
})
$win.Add_PreviewMouseWheel({
  param($s, $e)
  Write-FixtureLog 'mouse_wheel' @{ delta = [int]$e.Delta }
})
$win.Add_PreviewKeyDown({
  param($s, $e)
  $mods = [System.Windows.Input.Keyboard]::Modifiers
  $key = $e.Key.ToString()
  if ($e.Key -eq [System.Windows.Input.Key]::System) { $key = $e.SystemKey.ToString() }
  Write-FixtureLog 'key_down' @{
    key = $key
    ctrl = [bool]($mods -band [System.Windows.Input.ModifierKeys]::Control)
    alt = [bool]($mods -band [System.Windows.Input.ModifierKeys]::Alt)
    shift = [bool]($mods -band [System.Windows.Input.ModifierKeys]::Shift)
  }
})
$win.Add_ContentRendered({
  $win.Activate() | Out-Null
  $txt.Focus() | Out-Null
  $h = (New-Object System.Windows.Interop.WindowInteropHelper($win)).Handle.ToInt64()
  Write-FixtureLog 'ready' @{ hwnd = $h; pid = $PID }
})

$app = New-Object System.Windows.Application
$null = $app.Run($win)
