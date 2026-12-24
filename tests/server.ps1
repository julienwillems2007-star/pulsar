# Kleine webserver, alleen op deze pc bereikbaar, om de schermen te testen.
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$l = New-Object System.Net.HttpListener
$l.Prefixes.Add('http://localhost:8791/'); $l.Start()
Write-Host 'http://localhost:8791/web/index.html'
$types = @{ '.html' = 'text/html; charset=utf-8'; '.css' = 'text/css; charset=utf-8'; '.js' = 'text/javascript; charset=utf-8'; '.png' = 'image/png' }
while ($l.IsListening) {
  $c = $l.GetContext()
  try {
    $f = [IO.Path]::GetFullPath((Join-Path $root $c.Request.Url.LocalPath.TrimStart('/')))
    if ($f.StartsWith($root + '\') -and (Test-Path -LiteralPath $f -PathType Leaf)) {
      $b = [IO.File]::ReadAllBytes($f)
      $t = $types[[IO.Path]::GetExtension($f)]; if ($t) { $c.Response.ContentType = $t }
      $c.Response.Headers.Add('Cache-Control', 'no-store')
      $c.Response.OutputStream.Write($b, 0, $b.Length)
    } else { $c.Response.StatusCode = 404 }
  } catch { } finally { $c.Response.Close() }
}
