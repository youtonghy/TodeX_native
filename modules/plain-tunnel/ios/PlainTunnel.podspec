Pod::Spec.new do |s|
  s.name           = 'PlainTunnel'
  s.version        = '1.0.0'
  s.summary        = 'Loopback TCP forwarder for plain-HTTP backends on iOS'
  s.description    = 'Listens on 127.0.0.1 and forwards each connection byte for byte to a backend at a public plain-HTTP address, which App Transport Security keeps URLSession from reaching.'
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
