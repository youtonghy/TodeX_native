Pod::Spec.new do |s|
  s.name           = 'BackgroundLink'
  s.version        = '1.0.0'
  s.summary        = 'Keeps the TodeX backend links open in the background (Android only)'
  s.description    = 'iOS has no equivalent: this stub reports the service as unavailable so iOS builds link the module.'
  s.author         = 'TodeX'
  s.homepage       = 'https://github.com/youtonghy/TodeX_native'
  s.platforms      = { :ios => '15.1' }
  s.source         = { git: '' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
  s.source_files = '**/*.{h,m,mm,swift}'
end
