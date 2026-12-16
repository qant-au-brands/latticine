/* xoshiro256** and SplitMix64, transcribed from the algorithms published by Blackman and
   Vigna (xoshiro256starstar.c, splitmix64.c), to produce reference output. */
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>

static inline uint64_t rotl(const uint64_t x, int k) { return (x << k) | (x >> (64 - k)); }
static uint64_t s[4];

uint64_t next(void) {
  const uint64_t result = rotl(s[1] * 5, 7) * 9;
  const uint64_t t = s[1] << 17;
  s[2] ^= s[0];
  s[3] ^= s[1];
  s[1] ^= s[2];
  s[0] ^= s[3];
  s[2] ^= t;
  s[3] = rotl(s[3], 45);
  return result;
}

static uint64_t sm;
uint64_t splitmix(void) {
  uint64_t z = (sm += 0x9e3779b97f4a7c15);
  z = (z ^ (z >> 30)) * 0xbf58476d1ce4e5b9;
  z = (z ^ (z >> 27)) * 0x94d049bb133111eb;
  return z ^ (z >> 31);
}

int main(int argc, char **argv) {
  uint64_t seeds[] = {0, 1, 42, 20261216};
  for (int k = 0; k < 4; k++) {
    sm = seeds[k];
    for (int i = 0; i < 4; i++) s[i] = splitmix();
    printf("seed %llu:", (unsigned long long)seeds[k]);
    for (int i = 0; i < 6; i++) printf(" 0x%016llxn", (unsigned long long)next());
    printf("\n");
  }
  s[0] = 1; s[1] = 2; s[2] = 3; s[3] = 4;
  printf("state 1,2,3,4:");
  for (int i = 0; i < 6; i++) printf(" %llun", (unsigned long long)next());
  printf("\n");
  /* the 1,000,000th output from seed 42 */
  sm = 42;
  for (int i = 0; i < 4; i++) s[i] = splitmix();
  uint64_t v = 0;
  for (int i = 0; i < 1000000; i++) v = next();
  printf("seed 42, output 1000000: 0x%016llxn\n", (unsigned long long)v);
  return 0;
}
