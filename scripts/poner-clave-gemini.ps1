# Guarda la clave de Gemini (Crear con IA) en .gemini-clave, sin que quede escrita en la pantalla.
# Ese archivo no se sube a GitHub: scripts/build.mjs la pone en la app al compilar. En GitHub Actions va como el
# secreto GEMINI_API_KEY del repositorio.
# Uso: powershell -ExecutionPolicy Bypass -File scripts\poner-clave-gemini.ps1
$ErrorActionPreference = 'Stop'
$destino = Join-Path $PSScriptRoot '..\.gemini-clave'
$segura = Read-Host 'Pega la clave de Gemini y presiona Enter (no se verá)' -AsSecureString
$clave = [Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($segura)).Trim()
if ($clave -notmatch '^[A-Za-z0-9_\-\.]{30,60}$') { Write-Host 'Eso no parece una clave de Gemini. No se cambio nada.' -ForegroundColor Red; exit 1 }
[IO.File]::WriteAllText($destino, $clave, (New-Object Text.UTF8Encoding $false))
Write-Host ('Listo: clave guardada (termina en ' + $clave.Substring($clave.Length - 4) + '). Compila de nuevo para usarla.') -ForegroundColor Green
