// Blood runs as many tasks at once as there are CPUs and notices only slowly that one of them waits
// for a disk. A scan with a cold cache needs far more, so ask for them before Blood's runtime reads
// this variable, which happens ahead of `main`. The scan itself decides how many it starts. In the
// static `babesia-probe` this comes too late, so whoever starts it sets the variable.
#include <stdlib.h>

__attribute__((constructor)) static void allow_threads(void) { setenv("BLOOD_THREADS", "64", 0); }
