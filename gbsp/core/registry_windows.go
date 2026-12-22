package core

import (
	"syscall"
	"unsafe"
)

func registryString(root syscall.Handle, path, name string) string {
	keyPath, err := syscall.UTF16PtrFromString(path)
	if err != nil {
		return ""
	}
	value, err := syscall.UTF16PtrFromString(name)
	if err != nil {
		return ""
	}
	var key syscall.Handle
	if syscall.RegOpenKeyEx(root, keyPath, 0, syscall.KEY_READ, &key) != nil {
		return ""
	}
	defer syscall.RegCloseKey(key)
	var kind, size uint32
	if syscall.RegQueryValueEx(key, value, nil, &kind, nil, &size) != nil || kind != syscall.REG_SZ || size < 2 {
		return ""
	}
	// Rounded up: the registry allows a string of an odd number of bytes.
	buf := make([]uint16, (size+1)/2)
	if syscall.RegQueryValueEx(key, value, nil, &kind, (*byte)(unsafe.Pointer(&buf[0])), &size) != nil {
		return ""
	}
	return syscall.UTF16ToString(buf)
}
