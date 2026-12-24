# Abre o app empacotado como o menu Iniciar abre (IApplicationActivationManager), com argumentos.
param([string]$Aumid, [string]$Argumentos)
Add-Type -TypeDefinition @"
using System; using System.Runtime.InteropServices;
[ComImport, Guid("2e941141-7f97-4756-ba1d-9decde894a3d"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IAAM { [PreserveSig] int ActivateApplication([MarshalAs(UnmanagedType.LPWStr)] string id, [MarshalAs(UnmanagedType.LPWStr)] string args, int options, out uint pid); }
public static class Ativar {
  public static uint Abrir(string id, string args) {
    var m = (IAAM)Activator.CreateInstance(Type.GetTypeFromCLSID(new Guid("45BA127D-10A8-46EA-8AB7-56EA9078943C")));
    uint pid; int r = m.ActivateApplication(id, args, 0, out pid); Marshal.ThrowExceptionForHR(r); return pid;
  }
}
"@
[Ativar]::Abrir($Aumid, $Argumentos)
