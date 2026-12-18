require 'xcodeproj'
require 'fileutils'

project_path = 'mobile/ios/App/App.xcodeproj'
project = Xcodeproj::Project.open(project_path)
app = project.targets.find { |target| target.name == 'App' }
abort 'App target not found' unless app
destination = 'mobile/ios/App/WarmRoomLifecycleTests.swift'
FileUtils.cp('scripts/qa-ios-lifecycle/WarmRoomLifecycleTests.swift', destination)
target = project.new_target(:ui_test_bundle, 'WarmRoomLifecycleTests', :ios, '15.0')
source = project.main_group.new_file('WarmRoomLifecycleTests.swift')
target.source_build_phase.add_file_reference(source)
target.add_dependency(app)
target.build_configurations.each do |configuration|
  configuration.build_settings.merge!({
    'SWIFT_VERSION' => '5.0',
    'PRODUCT_NAME' => 'WarmRoomLifecycleTests',
    'PRODUCT_BUNDLE_IDENTIFIER' => 'com.thepropervolume.karaoke.qa.lifecycle',
    'GENERATE_INFOPLIST_FILE' => 'YES',
    'TEST_TARGET_NAME' => 'App',
    'TARGETED_DEVICE_FAMILY' => '1,2'
  })
end
attributes = project.root_object.attributes['TargetAttributes'] ||= {}
attributes[target.uuid] = { 'TestTargetID' => app.uuid }
project.save
scheme = Xcodeproj::XCScheme.new
scheme.add_build_target(app)
scheme.add_test_target(target)
scheme.set_launch_target(app)
scheme.save_as(project_path, 'WarmRoomLifecycleQA', true)
