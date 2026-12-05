#import <Foundation/Foundation.h>
#include <stdlib.h>
#include "bindings/bindings.h"

int main(int argc, char * argv[]) {
	@autoreleasepool {
		// The share queue of the share extension lies in the container of the app group (#945);
		// the core finds it through NIXE_APP_GROUP_CONTAINER (src-tauri/src/links/share.rs).
		NSURL *group = [[NSFileManager defaultManager]
			containerURLForSecurityApplicationGroupIdentifier:@"group.dev.nixe.app"];
		if (group != nil) {
			setenv("NIXE_APP_GROUP_CONTAINER", group.fileSystemRepresentation, 1);
		}
	}
	ffi::start_app();
	return 0;
}
