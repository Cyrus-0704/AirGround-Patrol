import {controller,XboxPilot} from './gamepad.js';

// Cancel Chromium's autoscroll on press, and keep the synthetic auxclick inert.
export function middleRecenter(surface, reset) {
    surface.addEventListener('mousedown', event => {
        if (event.button !== 1) return;
        event.preventDefault();
        reset();
    });
    surface.addEventListener('auxclick', event => {
        if (event.button === 1) event.preventDefault();
    });
}

// Both consoles share the same input state. Only the gateway issues leases.
export function pilot(send, selected, side, onFlightPage = () => true, videoReady = () => true, aircraft = () => null, autoFullscreen = true) {
    let status = {}, driving = 0, wanted = 0, seq = 0, epoch = 0, pauseUntil = 0;
    const keys = new Set();
    const xbox = new XboxPilot();
    const movement = new Set(['KeyW','KeyS','KeyA','KeyD','KeyQ','KeyE','KeyC','Space',
        'ShiftLeft','ShiftRight','ControlLeft','ControlRight',
        'ArrowUp','ArrowDown','ArrowLeft','ArrowRight']);
    const modes = { KeyH: 'HOVER', KeyR: 'RETURN_HOME', KeyP: 'AUTO_PATROL' };
    const digits = Array.from({length:10}, (_,i)=>'Digit'+i);
    const servicing = () => ['DIVERT','SWAP','EMERGENCY'].includes(aircraft()?.mode);
    let requested = false, locked = false, entered = false, requestId = 0;
    function showLock() {
        const message = !driving || xbox.using ? '' : locked ? '已锁定飞行键 · Esc 退出' : '键盘未锁定 · 用 C 下降，避免 Ctrl + W';
        document.querySelectorAll('[data-keyboard]').forEach(el => {
            el.hidden = !message;
            el.textContent = message;
            el.classList.toggle('unlocked', !locked);
        });
    }
    function unlock() {
        ++requestId;
        wanted = 0;
        pauseUntil = 0;
        xbox.reset();
        requested = locked = false;
        navigator.keyboard?.unlock?.();
        if (entered && document.fullscreenElement) document.exitFullscreen().catch(()=>{});
        entered = false;
        showLock();
    }
    // Browser-reserved combinations such as Ctrl+W require page-initiated fullscreen.
    async function captureKeys() {
        const request = ++requestId;
        requested = true;
        if (window.patrolDesktop) { locked = true; showLock(); return; }
        if (!navigator.keyboard?.lock) return;
        try {
            if (!document.fullscreenElement) {
                await document.documentElement.requestFullscreen();
                if (request !== requestId) {
                    if (!requested && document.fullscreenElement) await document.exitFullscreen();
                    return;
                }
                entered = true;
            }
            await navigator.keyboard.lock([...movement,...Object.keys(modes),'KeyV',...digits]);
            if (request !== requestId || !document.fullscreenElement) {
                if (!requested) navigator.keyboard.unlock();
                return;
            }
            locked = true;
        } catch { /* The controller also accepts C on clients without permission. */ }
        showLock();
    }
    function fullscreenChanged() {
        if (!document.fullscreenElement && (entered || locked)) release();
    }
    // A stalled feed can preserve an existing lease, never an old motion or a new grant.
    function videoPaused() {
        if (videoReady(driving)) { pauseUntil = 0; return false; }
        const now = performance.now();
        // feeds.fresh already allows 425 ms since the last decoded picture.
        pauseUntil ||= now + (1500 - 425);
        keys.clear();
        xbox.reset(true);
        if (side !== 'remote' || now >= pauseUntil || (xbox.using && !controller())) release();
        return true;
    }
    function command(cmd, id = Number(selected()), args = {}) {
        if (status.replay) return;
        if (id===Number(selected()) && servicing() && ['TAKE_CONTROL','MANUAL_MOVE','AUTO_PATROL','RETURN_HOME','HOVER'].includes(cmd)) return;
        if (cmd === 'TAKE_CONTROL') {
            if (!videoReady(id)) return;
            if (wanted && wanted !== id) release();
            wanted = id;
            if (!requested && (window.patrolDesktop || !xbox.using && navigator.userActivation?.isActive &&
                (autoFullscreen || document.fullscreenElement))) captureKeys();
        }
        if (cmd==='MANUAL_MOVE') {
            if (id !== driving || videoPaused()) return;
            if (xbox.motion) args={...args,pad:xbox.motion};
        }
        send({...args, type: 'CONTROL', cmd, id, owner: side, lease: status.leases?.[id-1] || 0,
            seq: ++seq, time: Math.round(performance.timeOrigin + performance.now()), keys: [...keys]});
    }
    function release() {
        keys.clear();
        if (driving) command('RELEASE_CONTROL', driving);
        driving = 0;
        unlock();
    }
    function update(next) {
        status = next;
        const id = (next.owners || []).indexOf(side) + 1;
        const lease = next.leases?.[id-1];
        const changed = epoch !== lease || driving !== id;
        // A grant can arrive after blur, a selection change or leaving pilot view.
        if (id && (id !== wanted || id !== Number(selected()) || document.hidden || !onFlightPage() ||
                   (changed && !videoReady(id)))) {
            command('RELEASE_CONTROL', id);
            driving = 0;
            keys.clear();
            if (id === wanted) unlock();
            return;
        }
        if (id && !changed) { videoPaused(); return; }
        if (changed) {
            keys.clear();
            epoch = lease;
            driving = id;
            if (id) command('MANUAL_MOVE', id);
            else unlock();
            showLock();
        }
        if (wanted && !id && (!next.flight || next.owners?.[wanted-1])) unlock();
    }
    function key(event) {
        const code = event.code, down = event.type === 'keydown';
        if (down && code === 'Escape' && driving) { release(); return; }
        if (down && (!onFlightPage() || document.querySelector('dialog[open],[popover]:popover-open') ||
            event.target.closest?.('input,textarea,select,[contenteditable]') ||
            event.altKey || event.metaKey)) return;
        if (down && !locked && (event.ctrlKey || code.startsWith('Control'))) return;
        if (modes[code] && down && !event.repeat && !event.ctrlKey) command(modes[code]);
        if (Number(selected()) !== driving || !driving) return;
        if (event.ctrlKey && (modes[code] || code==='KeyV' || digits.includes(code))) event.preventDefault();
        if (!movement.has(code)) return;
        event.preventDefault();
        if (event.repeat) return;
        if (down) keys.add(code);
        else keys.delete(code);
        command('MANUAL_MOVE', driving);
    }
    function pollPad() {
        const id=Number(selected()), owner=status.owners?.[id-1];
        const usable=status.flight && !status.replay && (!owner || owner===side) &&
            !document.hidden && document.hasFocus?.() && onFlightPage() && (driving===id || videoReady(id));
        const pad=usable && controller();
        const popup=pad && document.querySelector('dialog[open],[popover]:popover-open');
        const previous=xbox.using;
        let action;
        if(popup) {
            xbox.started=null;
            xbox.motion=null;
            xbox.neutral=true;
            xbox.last=performance.now();
        } else action=xbox.poll(pad,usable && aircraft(),performance.now(),driving===id);
        if(action==='RELEASE_CONTROL') release();
        else if(action && (action!=='TAKE_CONTROL' || !wanted)) command(action,id);
        if(previous!==xbox.using) showLock();
    }
    const tick = setInterval(() => {
        if (servicing()) { if (wanted || driving) release(); return; }
        if (wanted && (Number(selected()) !== wanted || !onFlightPage() || document.hidden ||
                       (!driving && !videoReady(wanted)))) { release(); return; }
        if (driving && videoPaused()) return;
        pollPad();
        if (driving) command('MANUAL_MOVE', driving);
    }, 50);
    window.addEventListener('keydown', key);
    window.addEventListener('keyup', key);
    window.addEventListener('blur', release);
    document.addEventListener('fullscreenchange', fullscreenChanged);
    return {update, command, release, destroy() {
        release();
        clearInterval(tick);
        window.removeEventListener('keydown', key);
        window.removeEventListener('keyup', key);
        window.removeEventListener('blur', release);
        document.removeEventListener('fullscreenchange', fullscreenChanged);
    }};
}
