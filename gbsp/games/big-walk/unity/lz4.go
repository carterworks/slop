package unity

import "errors"

var errLZ4 = errors.New("unity: corrupt lz4 block")

// lz4Decode decodes a raw LZ4 block that must fill dst exactly.
func lz4Decode(dst, src []byte) error {
	// LZ4 cannot expand more than 255:1, so a larger claim is corrupt.
	if len(dst) > 255*len(src) {
		return errLZ4
	}
	size := len(dst)
	n := 0
	i := 0
	for i < len(src) {
		token := src[i]
		i++
		lit, err := lz4Length(src, &i, int(token>>4), size)
		if err != nil || lit > len(src)-i || lit > size-n {
			return errLZ4
		}
		n += copy(dst[n:], src[i:i+lit])
		i += lit
		if i == len(src) {
			break
		}
		if i+2 > len(src) {
			return errLZ4
		}
		offset := int(src[i]) | int(src[i+1])<<8
		i += 2
		match, err := lz4Length(src, &i, int(token&15), size)
		match += 4
		if err != nil || offset == 0 || offset > n || match > size-n {
			return errLZ4
		}
		for ; match > 0; match-- {
			dst[n] = dst[n-offset]
			n++
		}
	}
	if n != size {
		return errLZ4
	}
	return nil
}

func lz4Length(src []byte, i *int, n, limit int) (int, error) {
	if n < 15 {
		return n, nil
	}
	for {
		if *i >= len(src) {
			return 0, errLZ4
		}
		b := src[*i]
		*i++
		n += int(b)
		if n > limit {
			return 0, errLZ4
		}
		if b != 255 {
			return n, nil
		}
	}
}
