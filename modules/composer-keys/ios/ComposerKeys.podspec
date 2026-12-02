Pod::Spec.new do |s|
  s.name           = 'ComposerKeys'
  s.version        = '1.0.0'
  s.summary        = 'Hardware-keyboard Return handling for the TodeX chat composer, and app shortcuts'
  s.description    = 'Return sends, Shift+Return inserts a newline, in the wrapped text input; app-level UIKeyCommands.'
  s.author         = 'TodeX'
  s.homepage       = 'https://github.com/youtonghy/TodeX_native'
  s.platforms      = { :ios => '15.1' }
  s.source         = { git: '' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
  s.source_files = '**/*.{h,m,mm,swift}'
end
