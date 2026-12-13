#include "../RidgeLogger/Record.h"
#include <cassert>
#include <cstdio>
int main(){
  Detector d; Point p={};p.mph=110;
  for(int i=0;i<200;i++){p.alt=21000+5*i;assert(!d.step(p));}
  d.reset();p.mph=180;
  for(int i=0;i<10;i++){p.alt=22000-10*i;assert(d.step(p)==(i==9));}
  assert(d.n==10 && d.active);
  p.mph=0;
  for(int i=0;i<23;i++)assert(d.step(p)==2);
  assert(d.step(p)==3 && !d.active);
  p.mph=250;
  for(int i=0;i<100;i++){p.alt=23000-10*i;d.step(p);}
  assert(d.active);
  for(int i=0;i<40;i++){p.alt+=10;d.step(p);}
  assert(!d.active);
  puts("Lift, descent, stop and uphill checks passed");
}
