Pod::Spec.new do |s|
  s.name           = 'PreviewServer'
  s.version        = '1.0.0'
  s.summary        = 'Loopback-only HTTP/1.1 server for the TodeX workbench browser'
  s.description    = 'Serves the Browser tab WebView on 127.0.0.1 / ::1 and hands each request to JavaScript, which forwards it to the backend.'
  s.author         = 'TodeX'
  s.homepage       = 'https://github.com/youtonghy/TodeX_native'
  s.platforms      = { :ios => '15.1' }
  s.source         = { git: '' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.frameworks     = 'Network'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
  s.source_files = '**/*.{h,m,mm,swift}'
end
