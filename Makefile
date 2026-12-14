CC ?= gcc
ROLE ?= all
OUTPUT ?= patrol
ifeq (,$(filter all flight gateway compute,$(ROLE)))
  $(error ROLE must be all, flight, compute or gateway)
endif
CFLAGS ?= -O2 -g
CFLAGS += -Wall -Wextra -Wformat=2 -std=gnu11 -pthread
CPPFLAGS += -D_GNU_SOURCE -I. -Icommon
LDLIBS = -pthread -lm
SOURCES := main.c common/network.c common/router.c common/record.c
ifneq (,$(wildcard .deps/usr/include/json-c/json.h))
  LOCAL_LIB := .deps/usr/lib/x86_64-linux-gnu
  CPPFLAGS += -isystem .deps/usr/include -isystem .deps/usr/include/x86_64-linux-gnu
  LDFLAGS += -L$(LOCAL_LIB) -Wl,-rpath-link,$(LOCAL_LIB) -Wl,--disable-new-dtags,-rpath,'$$ORIGIN/.deps/usr/lib/x86_64-linux-gnu'
  LDLIBS += -l:libjson-c.so.5
else
  LDLIBS += -ljson-c
endif
ifneq (,$(filter all flight gateway,$(ROLE)))
  CPPFLAGS += -DWITH_WEB
  SOURCES += common/web.c machine1/transcode.c
  LDLIBS += -lcivetweb
endif
ifneq (,$(filter all compute,$(ROLE)))
  CPPFLAGS += -DWITH_COMPUTE
  SOURCES += machine2/compute.c machine2/inference/client.c $(wildcard machine2/gpu_simulator/*.c)
  LDLIBS += -l:libcurl.so.4
endif
ifneq (,$(filter all flight,$(ROLE)))
  CPPFLAGS += -DWITH_FALLBACK
endif
ifneq (,$(filter all compute flight,$(ROLE)))
  LDLIBS += -lavcodec -lavutil -lswscale
endif
ifeq ($(ROLE),flight)
  CPPFLAGS += -DFLIGHT_ONLY
else ifeq ($(ROLE),gateway)
  CPPFLAGS += -DGATEWAY_ONLY
endif

.PHONY: all clean test
all:
	$(CC) $(CPPFLAGS) $(CFLAGS) $(SOURCES) $(LDFLAGS) $(LDLIBS) -o "$(OUTPUT).new"
	mv -f "$(OUTPUT).new" "$(OUTPUT)"
test: all
	./patrol sim-test
	python3 -B tests/integration.py
clean:
	rm -f patrol patrol.new
