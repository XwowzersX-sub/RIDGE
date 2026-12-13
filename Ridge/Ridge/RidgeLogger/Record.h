#pragma once
#include <stdint.h>
// Fixed-size flash format. Unix milliseconds, microdegrees, tenths of m/mph.
struct Point {
  uint64_t utc;
  int32_t lat, lon;
  uint16_t run, mph;
  int16_t alt;
  uint8_t peak, impact;
};
static_assert(sizeof(Point)==24,"Unexpected point layout");

// Hysteresis at 2 Hz. Keep the approach in RAM until the descent is confirmed.
struct Detector {
  Point buf[60];
  int n=0, stopped=0, rising=0, fast=0;
  float smooth=0, low=0;
  bool active=false, initialized=false;
  void reset() { n=stopped=rising=fast=0; active=initialized=false; }
  // 0 waiting, 1 start with buffer, 2 append, 3 end
  int step(Point p) {
    float h=p.alt/10.f;
    smooth=initialized ? smooth*0.75f+h*0.25f : h;
    initialized=true;
    if (!active) {
      if (p.mph<50) { n=0; return 0; }
      if (n==60) {
        for(int i=1;i<60;i++) buf[i-1]=buf[i];
        n--;
      }
      buf[n++]=p;
      if(n<10 || buf[0].alt/10.f-smooth<4.f) return 0;
      active=true; low=smooth;
      return 1;
    }
    stopped=p.mph<30 ? stopped+1 : 0;
    if(smooth<low) low=smooth;
    rising=smooth-low>9 ? rising+1 : 0;
    if(stopped>=24 || rising>=10) { reset(); return 3; }
    return 2;
  }
};
