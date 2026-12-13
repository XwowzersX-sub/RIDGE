#include "Record.h"
#include <FFat.h>
#include <esp_partition.h>
#include <time.h>
// Arduino Nano ESP32 | Tools > Pin Numbering > By GPIO number (legacy)
// Library Manager: TinyGPSPlus, Adafruit SSD1306, Adafruit GFX + dependencies.
// GPS TX -> D0, GPS RX optional -> D1. USB Serial Monitor at 115200.
// Use 3.3 V logic and common ground. Both I2C modules share A4/A5.
#include <Arduino.h>
#include <Wire.h>
#include <TinyGPS++.h>
#include <Adafruit_GFX.h>
#include <Adafruit_SSD1306.h>

constexpr int GPS_IN = 44, GPS_OUT = 43, DATA_PIN = 11, CLOCK_PIN = 12;
static_assert(A4 == DATA_PIN && A5 == CLOCK_PIN && D0 == GPS_IN && D1 == GPS_OUT,
              "Select Nano ESP32 and By GPIO number (legacy)");
constexpr unsigned GPS_BAUD = 9600;
constexpr bool RAW_NMEA = false; // true echoes GPS sentences to USB too
TinyGPSPlus gps;
Adafruit_SSD1306 oled(128, 64, &Wire, -1);
uint8_t screenAddr = 0, imu = 0, chip = 0;
uint32_t lastByte = 0, lastSentence = 0, lastFrame = 0, lastLog = 0;
bool received = false, decoded = false;

bool ping(uint8_t addr) {
  Wire.beginTransmission(addr);
  return Wire.endTransmission() == 0;
}

bool readRegs(uint8_t addr, uint8_t reg, uint8_t *buf, uint8_t count) {
  Wire.beginTransmission(addr);
  Wire.write(reg);
  if (Wire.endTransmission(false) != 0) return false;
  if (Wire.requestFrom(addr, count) != count) return false;
  for (int i = 0; i < count; ++i) buf[i] = Wire.read();
  return true;
}

bool writeReg(uint8_t addr, uint8_t reg, uint8_t value) {
  Wire.beginTransmission(addr);
  Wire.write(reg);
  Wire.write(value);
  return Wire.endTransmission() == 0;
}

void findIMU() {
  for (uint8_t a = 0x68; a <= 0x69; ++a) {
    uint8_t id;
    if (!readRegs(a, 0x75, &id, 1)) continue;
    Serial.printf("I2C 0x%02X WHO_AM_I=0x%02X\n", a, id);
    if (id != 0x70 && id != 0x71 && id != 0x73) continue;
    if (!writeReg(a, 0x6B, 1)) continue;
    delay(100);
    if (writeReg(a, 0x6C, 0) && writeReg(a, 0x1A, 3) &&
        writeReg(a, 0x1B, 0x10) && writeReg(a, 0x1C, 0x10) &&
        writeReg(a, 0x1D, 3)) { // +/-1000 deg/s, +/-8 g
      imu = a;
      chip = id;
      return;
    }
  }
}

int16_t signedWord(const uint8_t *p) {
  return int16_t((uint16_t(p[0]) << 8) | p[1]);
}

// Mount rigidly with the MPU +X arrow pointing forward and +Z up.
// Tilt starts on the first usable sample. Speed estimates horizontal ground speed.
constexpr float G = 9.80665f, MPH = 2.236936f, DEG = 57.29578f;
constexpr uint32_t FRESH = 2500; // ms, for GPS sending at least 1 Hz
float ux=0, uy=0, uz=1; // world up expressed in sensor coordinates
float bx=0, by=0, bz=0, loadG=0;
constexpr float LIMIT_MS = 0.5f / MPH;
float sumX=0, sumY=0, sumZ=0;
unsigned biasCount=0;
uint32_t biasStart=0;
bool biasStarted=false, biasDone=false;
bool ready=false, motionOK=false, anchored=false;
uint32_t lastSample=0, anchorTime=0;
float baseSpeed=0, deltaSpeed=0; // m/s

void anchor(float speed, uint32_t now) {
  baseSpeed=speed;
  anchorTime=now;
  deltaSpeed=0;
  anchored=true;
}

void updateMotion(float x,float y,float z,float wx,float wy,float wz,float dt,uint32_t now) {
  loadG=sqrtf(x*x+y*y+z*z);
  motionOK=false;
  if (loadG<0.01f || loadG>7.9f || fabsf(wx)>990 || fabsf(wy)>990 || fabsf(wz)>990) {
    ready=false;
    deltaSpeed=0;
    return;
  }
  // Optional gyro offset estimate. Never wait for consecutive samples.
  if (!biasStarted) { biasStarted=true; biasStart=now; }
  if (!biasDone) {
    if (now-biasStart>=1500) {
      if (biasCount>=10) {
        bx=sumX/biasCount; by=sumY/biasCount; bz=sumZ/biasCount;
      }
      biasDone=true;
    } else if (fabsf(loadG-1)<0.25f && wx*wx+wy*wy+wz*wz<100) {
      sumX+=wx; sumY+=wy; sumZ+=wz; ++biasCount;
    }
  }
  if (!ready || dt>0.12f) {
    ux=x/loadG; uy=y/loadG; uz=z/loadG;
    ready=true;
    deltaSpeed=0;
    return;
  }
  wx=(wx-bx)/DEG; wy=(wy-by)/DEG; wz=(wz-bz)/DEG;
  // Rotate up using the gyro, then slowly correct drift with gravity.
  float a=ux+dt*(uy*wz-uz*wy);
  float b=uy+dt*(uz*wx-ux*wz);
  float c=uz+dt*(ux*wy-uy*wx);
  float alignment=(a*x+b*y+c*z)/fmaxf(loadG,0.001f);
  if (fabsf(loadG-1)<0.22f) {
    float k=dt/((alignment>0.99f ? 0.6f : 2.5f)+dt);
    a+=k*(x/loadG-a); b+=k*(y/loadG-b); c+=k*(z/loadG-c);
  }
  float norm=sqrtf(a*a+b*b+c*c);
  ux=a/norm; uy=b/norm; uz=c/norm;
  // Project acceleration onto horizontal forward. This cancels gravity.
  float flat=sqrtf(uy*uy+uz*uz);
  if (!anchored || now-anchorTime>1200 || flat<0.5f || loadG<0.4f || loadG>2.0f) {
    deltaSpeed=0;
    return;
  }
  motionOK=true;
  float forward=G*(x-ux*(ux*x+uy*y+uz*z))/flat;
  if (fabsf(forward)<0.18f) forward=0;
  // Suppress stationary jitter and limit drift between GPS updates.
  if (baseSpeed<LIMIT_MS) { deltaSpeed=0; return; }
  deltaSpeed=fmaxf(-LIMIT_MS,fminf(LIMIT_MS,deltaSpeed+forward*dt));
}

void sampleMotion(uint32_t now) {
  if (!imu || now-lastSample<20) return;
  float dt=(now-lastSample)*0.001f;
  lastSample=now;
  uint8_t data[14];
  if (!readRegs(imu,0x3B,data,14)) {
    ready=motionOK=false;
    deltaSpeed=0;
    return;
  }
  updateMotion(signedWord(data)/4096.f,signedWord(data+2)/4096.f,
    signedWord(data+4)/4096.f,signedWord(data+8)/32.8f,
    signedWord(data+10)/32.8f,signedWord(data+12)/32.8f,dt,now);
}

constexpr int CLEAR_PIN=5; // D2, optional normally-open button to GND
const char *logName="/ridge1.bin";
Detector runs;
File out;
uint16_t runID=0, best=0, previous=0, currentTop=0;
uint32_t countPts=0, lastImpact=0, goodAt=0;
bool mounted=false, blocked=false, valid=false;
float peakG=0, live=0;
uint64_t epoch=0;
uint32_t epochStart=0;
const char *statusText="GPS SEARCH";

void finishRun() {
  if(out) { out.close(); if(currentTop) previous=currentTop; }
  currentTop=0;
  runs.reset();
}
void storageStart() {
  bool blank=true;
  {
    // Initialize only an entirely erased filesystem partition.
    const esp_partition_t *part=esp_partition_find_first(ESP_PARTITION_TYPE_DATA,ESP_PARTITION_SUBTYPE_DATA_FAT,"ffat");
    if(!part) return;
    uint8_t buf[512];
    for(size_t i=0;blank && i<part->size;i+=sizeof(buf)) {
      if(esp_partition_read(part,i,buf,sizeof(buf))!=ESP_OK) return;
      for(uint8_t x:buf) if(x!=255) { blank=false; break; }
    }
    mounted=FFat.begin(blank);
  }
  if(!mounted || !FFat.exists(logName)) return;
  File file=FFat.open(logName,"r");
  if(!file) { blocked=true; return; }
  Point p;
  while(file.read((uint8_t*)&p,sizeof(p))==sizeof(p)) {
    if(p.run!=runID) { runID=p.run; previous=0; }
    if(p.mph>previous) previous=p.mph;
    if(p.mph>best) best=p.mph;
    countPts++;
  }
  blocked=file.size()!=sizeof(Point)*countPts;
  file.close();
}
bool eraseRuns() {
  if(!mounted || runs.active) return false;
  if(FFat.exists(logName) && !FFat.remove(logName)) return false;
  best=previous=currentTop=runID=countPts=0;
  blocked=false;
  runs.reset();
  return true;
}
void savePoint(Point p) {
  if(blocked) return;
  p.run=runID;
  if(!out || out.write((const uint8_t*)&p,sizeof(p))!=sizeof(p)) {
    blocked=true; return;
  }
  countPts++;
  if(p.mph>best) best=p.mph;
  if(p.mph>currentTop) currentTop=p.mph;
  if(countPts%10==0) {
    out.flush();
    if(out.getWriteError() || FFat.usedBytes()+32768>=FFat.totalBytes()) blocked=true;
  }
}
void recordTick(uint32_t now) {
  float g=peakG; peakG=0;
  valid=anchored && now-anchorTime<FRESH && gps.location.isValid() &&
    gps.location.age()<FRESH && gps.altitude.isValid() && gps.altitude.age()<FRESH &&
    gps.satellites.isValid() && gps.satellites.value()>=4 &&
    (!gps.hdop.isValid() || gps.hdop.hdop()<5) && epoch;
  if(!valid || baseSpeed*MPH>110) {
    valid=false;
    statusText=(!received || now-lastByte>3000) ? "GPS SILENT" : "GPS SEARCH";
    if(!runs.active || now-goodAt>5000) finishRun();
    return;
  }
  goodAt=now;
  live=baseSpeed<LIMIT_MS ? 0 : MPH*(baseSpeed+((ready && motionOK && now-anchorTime<=1200)?deltaSpeed:0));
  if(!mounted || blocked) return;
  Point p={};
  p.utc=epoch+uint32_t(now-epochStart);
  p.lat=lround(gps.location.lat()*1e6);
  p.lon=lround(gps.location.lng()*1e6);
  p.alt=lround(constrain(gps.altitude.meters(),-500.,3276.)*10);
  p.mph=lroundf(live*10);
  p.peak=lroundf(g*10);
  if(g>=3.5f && (!lastImpact || now-lastImpact>4000)) { p.impact=1; lastImpact=now; }
  int event=runs.step(p);
  if(event==1) {
    out=FFat.open(logName,"a");
    runID++;
    for(int i=0;i<runs.n;i++) savePoint(runs.buf[i]);
    if(out) out.flush();
  } else if(event==2) savePoint(p);
  else if(event==3) finishRun();
  if(blocked) finishRun();
  statusText=runs.active ? "RECORDING" : runs.n ? "CHECKING" : "READY";
}
void displayStats(const char *msg) {
  if(!screenAddr) return;
  oled.clearDisplay();
  oled.setTextColor(SSD1306_WHITE);
  oled.setTextSize(1); oled.setCursor(0,0);
  oled.printf("%s  #%u",msg,runID);
  oled.setTextSize(2); oled.setCursor(0,13);
  oled.printf("BEST %4.1f",best/10.f);
  oled.setCursor(0,34); oled.printf("LAST %4.1f",previous/10.f);
  oled.setTextSize(1); oled.setCursor(0,55);
  if(valid) oled.printf("NOW %.1f MPH",live);
  else oled.print("MPH");
  if(mounted && FFat.totalBytes()) { oled.setCursor(92,55); oled.printf("%u%%",unsigned(100*FFat.usedBytes()/FFat.totalBytes())); }
  oled.display();
}

void dumpRuns() {
  if(!mounted || runs.active) { Serial.println("{\"error\":\"Storage unavailable or recording\"}"); return; }
  displayStats("USB EXPORT");
  File f;
  if(countPts) f=FFat.open(logName,"r");
  Serial.printf("{\"begin\":%u,\"version\":1}\n",countPts);
  Point p;
  uint32_t hash=2166136261u;
  char line[192];
  for(uint32_t i=0;i<countPts;i++) {
    if(!Serial || !f || f.read((uint8_t*)&p,sizeof(p))!=sizeof(p)) {
      Serial.println("{\"error\":\"Read interrupted\"}"); return;
    }
    snprintf(line,sizeof(line),"{\"run\":%u,\"t\":%llu,\"lat\":%.6f,\"lon\":%.6f,\"mph\":%.1f,\"m\":%.1f,\"g\":%.1f,\"hit\":%u}",
      p.run,(unsigned long long)p.utc,p.lat/1e6,p.lon/1e6,p.mph/10.,p.alt/10.,p.peak/10.,p.impact);
    for(char *c=line;*c;c++) hash=(hash^uint8_t(*c))*16777619u;
    Serial.println(line);
    if(i%128==0) delay(1);
  }
  if(f) f.close();
  Serial.printf("{\"end\":%u,\"hash\":%u}\n",countPts,hash);
  while(Serial1.available()) Serial1.read();
  runs.reset();
  anchored=false;
}
void commands() {
  static String cmd;
  while(Serial.available()) {
    char c=Serial.read();
    if(c=='\n') {
      if(cmd=="RIDGE GET") dumpRuns();
      else if(!mounted && cmd=="INITIALIZE EMPTY RIDGE FAT") {
        // Manual recovery only. This reformats the entire FAT partition.
        if(FFat.format()) { Serial.println("FAT initialized. Restarting."); delay(500); ESP.restart(); }
        else Serial.println("Format failed. Check default FAT partition scheme.");
      }
      else if(cmd.startsWith("RIDGE ERASE ")) {
        if(cmd==String("RIDGE ERASE ")+String(countPts) && eraseRuns()) Serial.println("{\"erased\":true}");
        else Serial.println("{\"error\":\"Busy or log changed. Import again.\"}");
      }
      cmd="";
    } else if(c!='\r' && cmd.length()<45) cmd+=c;
  }
}
const char *button(uint32_t now) {
  static uint32_t down=0;
  static bool armed=false;
  static bool done=false;
  if(digitalRead(CLEAR_PIN)==HIGH) { armed=true; down=0; done=false; return nullptr; }
  if(!armed || runs.active || !mounted) { armed=false; down=0; return nullptr; }
  if(!down) down=now;
  if(now-down>=6000 && !done) { eraseRuns(); done=true; }
  if(done) return countPts ? "ERASE FAILED" : "CLEARED";
  return "HOLD 6s ERASE";
}
void setup() {
  Serial.begin(115200);
  delay(1000);
  pinMode(CLEAR_PIN,INPUT_PULLUP);
  storageStart();
  Wire.begin(DATA_PIN, CLOCK_PIN);
  for (int a=1; a<127; ++a) if (ping(a)) Serial.printf("Found I2C 0x%02X\n", a);
  findIMU();
  screenAddr = ping(0x3C) ? 0x3C : (ping(0x3D) ? 0x3D : 0);
  if (screenAddr && !oled.begin(SSD1306_SWITCHCAPVCC, screenAddr, false, false)) screenAddr=0;
  if (screenAddr) {
    oled.ssd1306_command(SSD1306_SETCONTRAST);
    oled.ssd1306_command(255); // Maximum SSD1306 contrast
  }
  Serial1.setRxBufferSize(2048);
  Serial1.begin(GPS_BAUD, SERIAL_8N1, GPS_IN, GPS_OUT);
}

void loop() {
  while (Serial1.available()) {
    int c = Serial1.read();
    if (c < 0) break;
    received=true;
    lastByte=millis();
    if (RAW_NMEA) Serial.write((uint8_t)c);
    if (gps.encode((char)c)) {
      decoded=true;
      lastSentence=lastByte;
      if (gps.speed.isUpdated() && gps.speed.isValid()) {
        float speed=gps.speed.mps(); // consumes the updated flag
        anchor(speed,lastByte);
      }
    }
  }
  uint32_t now=millis();
  sampleMotion(now);
  if(!epoch && gps.date.isValid() && gps.time.isValid() && gps.date.year()>=2020 &&
     gps.date.age()<1500 && gps.time.age()<1500) {
    struct tm ts={};
    ts.tm_year=gps.date.year()-1900; ts.tm_mon=gps.date.month()-1; ts.tm_mday=gps.date.day();
    ts.tm_hour=gps.time.hour(); ts.tm_min=gps.time.minute(); ts.tm_sec=gps.time.second();
    epoch=uint64_t(mktime(&ts))*1000+gps.time.centisecond()*10+gps.time.age();
    epochStart=now;
  }
  if(imu && loadG>peakG) peakG=loadG;
  const char *notice=button(now);
  if(now-lastLog>=500) {
    lastLog=(now-lastLog>=1000)?now:lastLog+500;
    recordTick(now);

    displayStats(notice ? notice : !mounted ? "CHECK FAT" : blocked ? "LOG STOPPED" : statusText);
    if(Serial && !valid) Serial.println(statusText);
    if(Serial && valid) Serial.printf("%.6f, %.6f | %.1f mph | Pitch %.1f Roll %.1f | %.2f g | %s\n",
      gps.location.lat(),gps.location.lng(),live,DEG*atan2f(-ux,sqrtf(uy*uy+uz*uz)),DEG*atan2f(uy,uz),loadG,statusText);
  }
  commands();
}
