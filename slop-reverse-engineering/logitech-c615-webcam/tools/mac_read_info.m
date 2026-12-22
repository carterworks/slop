#import <Foundation/Foundation.h>

@interface LogiDeviceInfo : NSObject
@property(nonatomic, readonly) NSString *name;
@property(nonatomic, readonly) UInt16 productID;
@property(nonatomic, readonly) UInt16 vendorID;
@property(nonatomic, readonly) UInt16 revisionID;
@end

@interface LogiVideoDevice : NSObject
+ (NSArray *)getVideoDeviceList;
- (instancetype)initWithDeviceInfo:(LogiDeviceInfo *)deviceInfo;
- (OSStatus)openDevice;
- (void)closeDevice;
- (NSDictionary *)getFirmwareVersion;
- (NSNumber *)getFirmwareCRCControl;
- (NSDictionary *)getEEPROMInfo;
@end

int main(void) {
  @autoreleasepool {
    LogiDeviceInfo *target = nil;
    for (LogiDeviceInfo *deviceInfo in [LogiVideoDevice getVideoDeviceList]) {
      if (deviceInfo.vendorID == 0x046d && deviceInfo.productID == 0x082c) {
        target = deviceInfo;
        break;
      }
    }
    if (target == nil) {
      fprintf(stderr, "Logitech C615 (046d:082c) not found\n");
      return 1;
    }

    LogiVideoDevice *device = [[LogiVideoDevice alloc] initWithDeviceInfo:target];
    OSStatus status = [device openDevice];
    if (status != noErr) {
      fprintf(stderr, "Unable to open C615 for read-only queries: %d\n", status);
      return 1;
    }

    NSDictionary *result = @{
      @"name" : target.name ?: [NSNull null],
      @"vendor_id" : @(target.vendorID),
      @"product_id" : @(target.productID),
      @"revision_id" : @(target.revisionID),
      @"firmware_version" : [device getFirmwareVersion] ?: [NSNull null],
      @"firmware_crc" : [device getFirmwareCRCControl] ?: [NSNull null],
      @"eeprom" : [device getEEPROMInfo] ?: [NSNull null],
    };
    [device closeDevice];

    NSError *error = nil;
    NSData *json = [NSJSONSerialization dataWithJSONObject:result
                                                   options:NSJSONWritingPrettyPrinted |
                                                           NSJSONWritingSortedKeys
                                                     error:&error];
    if (json == nil) {
      fprintf(stderr, "Unable to serialize result: %s\n", error.description.UTF8String);
      return 1;
    }
    fwrite(json.bytes, 1, json.length, stdout);
    fputc('\n', stdout);
  }
  return 0;
}
