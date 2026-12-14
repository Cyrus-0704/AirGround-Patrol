#include "common/patrol.h"
#include <stdio.h>
#include <stdlib.h>
#ifdef WITH_COMPUTE
#include "machine2/gpu_simulator/sim.h"
#endif

enum Role role;
static int usage(void) {
    fprintf(stderr,"Usage: ./patrol flight|compute|gateway [--host IPv4] [--record FILE | --replay FILE]\n"
                   "       ./patrol sim-test | sim-load\n");
    return 2;
}
static void roles(void) {
#if defined(FLIGHT_ONLY)
    puts("flight");
#elif defined(GATEWAY_ONLY)
    puts("gateway");
#elif !defined(WITH_WEB)
    puts("compute");
#else
    puts("flight compute gateway");
#endif
}
int main(int argc, char **argv) {
    setvbuf(stdout,NULL,_IOLBF,0);
    if (argc<2) return usage();
    const char *mode=argv[1];
    if (!strcmp(mode,"--roles")) { roles(); return 0; }
#if defined(FLIGHT_ONLY)
    if (strcmp(mode,"flight")) return usage();
#elif defined(GATEWAY_ONLY)
    if (strcmp(mode,"gateway")) return usage();
#endif
#ifdef WITH_COMPUTE
    if (!strcmp(mode,"sim-test")) return sim_test();
    if (!strcmp(mode,"sim-load")) return sim_load();
    if (!strcmp(mode,"compute")) role=COMPUTE;
    else
#endif
#ifdef WITH_WEB
    if (!strcmp(mode,"flight")) role=FLIGHT;
    else if (!strcmp(mode,"gateway")) role=GATEWAY;
    else
#endif
    return usage();
    const char *host="127.0.0.1", *path=NULL;
    bool playback=false;
    for (int i=2;i<argc;i+=2) {
        if (i+1>=argc) return usage();
        if (!strcmp(argv[i],"--host")) host=argv[i+1];
        else if (role==GATEWAY && !path && (!strcmp(argv[i],"--record") || !strcmp(argv[i],"--replay"))) {
            path=argv[i+1];
            playback=!strcmp(argv[i],"--replay");
        } else return usage();
    }
    if (path) record_open(path,playback);
    printf("AirGround Patrol · %s | %s%s\n",mode,host,playback?" (replay)":"");
    return serve(host);
}
