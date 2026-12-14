#ifndef PATROL_SIM_H
#define PATROL_SIM_H

/* Single-threaded compute child. One UTF-8 JSON document per SOCK_SEQPACKET packet. */
int sim_main(int fd);
int sim_test(void);
int sim_load(void);

#endif
