/**
 * The drivable car's core: the physics, the pose, walls and crashes, the engine and tyres, the chase
 * camera, the rolling wheels. From the Shoggoth World hack (src/game/shoggoth/overlay/car_core.inc.c
 * there, New York's tuning), as Earth 64 uses it: included by e64_car.c, which defines before it
 *   CAR_STATE     the driven car's state (struct E64Car gE64Car)
 *   ACT_SH_DRIVE  Mario's driving action (ACT_E64_DRIVE)
 * Changes for Earth 64: no speedometer dial (the HUD prints the speed), the camera's ray test is
 * e64_ray_clear_distance, and the car stays inside the map's half-extent.
 */

#ifndef CLAMP
#define CLAMP(x, lo, hi) ((x) < (lo) ? (lo) : (x) > (hi) ? (hi) : (x))
#endif

/* ------------------------------------------------------------------------------------ tuning */
#ifndef CAR_TOP_SPEED
#define CAR_TOP_SPEED     95.0f     // units per frame (Mario runs at 32): ~100 km/h on the dial
#endif
#ifndef CAR_ACCEL
#define CAR_ACCEL         3.3f      // throttle at a standstill (tapers off towards the top speed)
#endif
#ifndef CAR_BRAKE
#define CAR_BRAKE         4.2f
#endif
#ifndef CAR_REVERSE_TOP
#define CAR_REVERSE_TOP   34.0f
#endif
#ifndef CAR_REVERSE_ACCEL
#define CAR_REVERSE_ACCEL 1.5f
#endif
#ifndef CAR_ROLL_DRAG
#define CAR_ROLL_DRAG     0.35f     // coasting
#endif
#ifndef CAR_GRIP
#define CAR_GRIP          0.20f     // share of the sideways slip kept each frame (lower: grippier)
#endif
#ifndef CAR_DRIFT_GRIP
#define CAR_DRIFT_GRIP    0.92f     // under the handbrake
#endif
#ifndef CAR_STEER_RATE
#define CAR_STEER_RATE    0x3A0     // yaw per frame at full lock, mid speed
#endif
#ifndef CAR_STEER_TOP_LOSS
#define CAR_STEER_TOP_LOSS 0.42f    // ... less this share at the top speed
#endif
#ifndef CAR_DRIFT_STEER
#define CAR_DRIFT_STEER   1.55f     // ... times this while drifting
#endif
#ifndef CAR_DRIFT_TOP
#define CAR_DRIFT_TOP     0.9f      // the top speed's share in a drift
#endif
#ifndef CAR_DRIFT_DRAG
#define CAR_DRIFT_DRAG    0.988f    // speed kept each frame of a drift
#endif
#ifndef CAR_GRAVITY
#define CAR_GRAVITY       4.4f
#endif
#ifndef CAR_MAX_FALL
#define CAR_MAX_FALL      -90.0f
#endif
#ifndef CAR_LAUNCH_TOL
#define CAR_LAUNCH_TOL    9.0f      // how far the road may fall away below the car's arc before it flies
#endif
#ifndef CAR_STEP_UP
#define CAR_STEP_UP       56.0f     // highest ledge the wheels climb (walls start above it)
#endif
#ifndef CAR_WALL_R
#define CAR_WALL_R        100.0f
#endif
#ifndef CAR_KMH
#define CAR_KMH           1.08f     // units per frame -> km/h on the dial
#endif

/* the chase camera */
#ifndef CAR_CAM_DIST
#define CAR_CAM_DIST      640.0f    // behind the car ...
#endif
#ifndef CAR_CAM_DIST_K
#define CAR_CAM_DIST_K    3.2f      // ... and this much further per unit of speed
#endif
#ifndef CAR_CAM_H
#define CAR_CAM_H         250.0f    // above it ...
#endif
#ifndef CAR_CAM_H_K
#define CAR_CAM_H_K       1.0f
#endif
#ifndef CAR_CAM_FOV
#define CAR_CAM_FOV       52.0f     // the field of view standing ...
#endif
#ifndef CAR_CAM_FOV_K
#define CAR_CAM_FOV_K     0.11f     // ... widening with speed
#endif
#ifndef CAR_CAM_FOCUS_H
#define CAR_CAM_FOCUS_H   150.0f
#endif

/* the car, local: +z the nose, +x the left (driver's) side */
#ifndef CAR_HALF_LEN
#define CAR_HALF_LEN      232.0f
#endif
#ifndef CAR_HALF_W
#define CAR_HALF_W        106.0f
#endif
#ifndef CAR_AXLE_F
#define CAR_AXLE_F        140.0f
#endif
#ifndef CAR_AXLE_R
#define CAR_AXLE_R        -150.0f
#endif
#ifndef CAR_TRACK
#define CAR_TRACK         88.0f
#endif
#ifndef CAR_WHEEL_R
#define CAR_WHEEL_R       36.0f
#endif
#ifndef CAR_SEAT_X
#define CAR_SEAT_X        48.0f
#endif
#ifndef CAR_SEAT_Y
#define CAR_SEAT_Y        46.0f
#endif
#ifndef CAR_SEAT_Z
#define CAR_SEAT_Z        4.0f
#endif

extern struct CameraFOVStatus sFOVState;

static Vec3f sSafePos;

/* ------------------------------------------------------------------------------------ helpers */

/* car-local (x left, y up, z nose) -> world, with the car's yaw, pitch and roll (as the renderer does,
   mtxf_rotate_zxy_and_translate) */
static void car_to_world(f32 lx, f32 ly, f32 lz, Vec3f out) {
    struct ShCar *c = &CAR_STATE;
    f32 sx = sins(c->pitch), cx = coss(c->pitch);
    f32 sy = sins(c->yaw), cy = coss(c->yaw);
    f32 sz = sins(c->roll), cz = coss(c->roll);

    out[0] = c->pos[0] + lx * (cy * cz + sx * sy * sz) + ly * (-cy * sz + sx * sy * cz) + lz * (cx * sy);
    out[1] = c->pos[1] + lx * (cx * sz) + ly * (cx * cz) + lz * (-sx);
    out[2] = c->pos[2] + lx * (-sy * cz + sx * cy * sz) + ly * (sy * sz + sx * cy * cz) + lz * (cx * cy);
}

/* flat (yaw only) local offsets */
static void car_flat(f32 lx, f32 lz, f32 *x, f32 *z) {
    s16 yaw = CAR_STATE.yaw;

    *x = CAR_STATE.pos[0] + lx * coss(yaw) + lz * sins(yaw);
    *z = CAR_STATE.pos[2] - lx * sins(yaw) + lz * coss(yaw);
}

/* a world point in the car's flat frame: along (+ nose) and side (+ left) */
static void car_local(f32 x, f32 z, f32 *along, f32 *side) {
    f32 dx = x - CAR_STATE.pos[0];
    f32 dz = z - CAR_STATE.pos[2];
    s16 yaw = CAR_STATE.yaw;

    *along = dx * sins(yaw) + dz * coss(yaw);
    *side = dx * coss(yaw) - dz * sins(yaw);
}

static f32 floor_at(f32 x, f32 y, f32 z, struct Surface **surf) {
    f32 h = find_floor(x, y + CAR_STEP_UP, z, surf);

    if (*surf == NULL) {
        return FLOOR_LOWER_LIMIT; // (no floor: far below any ground, which may lie as low as -28000)
    }
    return h;
}

static void car_sync_object(void) {
    struct Object *car = CAR_STATE.obj;

    car->oPosX = CAR_STATE.pos[0];
    car->oPosY = CAR_STATE.pos[1];
    car->oPosZ = CAR_STATE.pos[2];
    car->oFaceAngleYaw = car->oMoveAngleYaw = CAR_STATE.yaw;
    car->oFaceAnglePitch = CAR_STATE.pitch;
    car->oFaceAngleRoll = CAR_STATE.roll;
    car->header.gfx.pos[0] = CAR_STATE.pos[0];
    car->header.gfx.pos[1] = CAR_STATE.pos[1];
    car->header.gfx.pos[2] = CAR_STATE.pos[2];
    car->header.gfx.angle[0] = CAR_STATE.pitch;
    car->header.gfx.angle[1] = CAR_STATE.yaw;
    car->header.gfx.angle[2] = CAR_STATE.roll;
}

static void car_from_object(void) {
    struct Object *car = CAR_STATE.obj;

    CAR_STATE.pos[0] = car->oPosX;
    CAR_STATE.pos[1] = car->oPosY;
    CAR_STATE.pos[2] = car->oPosZ;
    CAR_STATE.yaw = car->oFaceAngleYaw;
    CAR_STATE.pitch = car->oFaceAnglePitch;
    CAR_STATE.roll = car->oFaceAngleRoll;
}

static struct Object *spawn_at(s32 model, const BehaviorScript *bhv, f32 x, f32 y, f32 z) {
    struct Object *p = spawn_object(CAR_STATE.obj, model, bhv);

    if (p != NULL) {
        p->oPosX = x;
        p->oPosY = y;
        p->oPosZ = z;
    }
    return p;
}

/* Mario in the driver's seat */
static void mario_seat(struct MarioState *m) {
    Vec3f p;

    car_to_world(CAR_SEAT_X, CAR_SEAT_Y, CAR_SEAT_Z, p);
    vec3f_copy(m->pos, p);
    vec3f_copy(m->marioObj->header.gfx.pos, p);
    vec3s_set(m->marioObj->header.gfx.angle, CAR_STATE.pitch, CAR_STATE.yaw, CAR_STATE.roll);
    m->faceAngle[0] = 0;
    m->faceAngle[1] = CAR_STATE.yaw;
    m->faceAngle[2] = 0;
}

/* ------------------------------------------------------------------------------------ physics */

/* walls at three points along the car, two heights; returns the strongest push's wall normal */
static s32 car_walls(f32 *nx, f32 *nz) {
    struct WallCollisionData wc;
    f32 pts[3];
    s32 i, h, hit = FALSE;
    f32 best = 0.0f;

    pts[0] = CAR_HALF_LEN - CAR_WALL_R + 8.0f;
    pts[1] = 0.0f;
    pts[2] = -(CAR_HALF_LEN - CAR_WALL_R + 8.0f);
    for (i = 0; i < 3; i++) {
        for (h = 0; h < 2; h++) {
            f32 x, z, dx, dz, d;
            car_flat(0.0f, pts[i], &x, &z);
            wc.x = x;
            wc.y = CAR_STATE.pos[1];
            wc.z = z;
            wc.offsetY = h ? 110.0f : CAR_STEP_UP - 6.0f;
            wc.radius = CAR_WALL_R;
            if (find_wall_collisions(&wc) == 0) {
                continue;
            }
            dx = wc.x - x;
            dz = wc.z - z;
            d = dx * dx + dz * dz;
            if (d < 0.01f) {
                continue;
            }
            CAR_STATE.pos[0] += dx;
            CAR_STATE.pos[2] += dz;
            hit = TRUE;
            if (d > best) {
                best = d;
                d = sqrtf(d);
                *nx = dx / d;
                *nz = dz / d;
            }
        }
    }
    return hit;
}

static void car_crash(f32 strength, f32 nx, f32 nz) {
    struct MarioState *m = gMarioState;
    f32 x = CAR_STATE.pos[0] - nx * 110.0f;
    f32 z = CAR_STATE.pos[2] - nz * 110.0f;

    CAR_STATE.crashes++;
    CAR_STATE.crashTimer = 12;
    e64_sound_car_event(E64_CAR_EV_CRASH, strength); // (Earth 64: e64_sound.c)
    if (strength > 45.0f) {
        play_sound(SOUND_GENERAL_BIG_POUND, CAR_STATE.obj->header.gfx.cameraToObject);
    }
    set_camera_shake_from_hit(strength > 45.0f ? SHAKE_LARGE_DAMAGE : SHAKE_SMALL_DAMAGE);
    spawn_at(MODEL_NONE, bhvTriangleParticleSpawner, x, CAR_STATE.pos[1] + 70.0f, z);
    if (strength > 45.0f) {
        spawn_at(MODEL_NONE, bhvHorStarParticleSpawner, x, CAR_STATE.pos[1] + 70.0f, z);
    }
}

static void car_physics(struct MarioState *m) {
    struct ShCar *c = &CAR_STATE;
    struct Controller *ctl = m->controller;
    u16 down = ctl->buttonDown;
    u16 pressed = ctl->buttonPressed;
    f32 fx, fz, rx, rz, vf, vr, top, steerIn, rate, speed, target;
    f32 hFL, hFR, hRL, hRR, hF, hR, ground, predicted;
    struct Surface *sFL, *sFR, *sRL, *sRR, *sC;
    f32 nx = 0.0f, nz = 0.0f, x, z, vn;
    s32 n, i, driving = !c->warping && !c->exitRequest;

#ifdef CAR_RACE
    if (c->autoBrake) {
        driving = FALSE;
    }
#endif
    // inputs (the camera shouldn't see R or the C buttons: they're ours now)
    steerIn = driving ? ctl->stickX / 64.0f : 0.0f;
#ifdef CAR_RACE
    if (c->autoBrake) {
        steerIn = c->autoSteer;
    }
#endif
    steerIn = CLAMP(steerIn, -1.0f, 1.0f);
    c->drifting = driving && (down & R_TRIG) && c->grounded;
    if (driving && (down & U_CBUTTONS)) {
        c->hornTimer = MAX(c->hornTimer, (pressed & U_CBUTTONS) ? 6 : 2);   // (held: it sounds as long; e64_sound.c)
    }
    c->lookBack = (down & D_CBUTTONS) != 0;
    if (down & L_CBUTTONS) {
        c->camSwing = approach_s16_symmetric(c->camSwing, 0x3000, 0x300);
    } else if (down & R_CBUTTONS) {
        c->camSwing = approach_s16_symmetric(c->camSwing, -0x3000, 0x300);
    } else {
        c->camSwing = approach_s16_symmetric(c->camSwing, 0, 0x200);
    }
    ctl->buttonPressed &= ~(R_TRIG | U_CBUTTONS | D_CBUTTONS | L_CBUTTONS | R_CBUTTONS);
    ctl->buttonDown &= ~(R_TRIG | U_CBUTTONS | D_CBUTTONS | L_CBUTTONS | R_CBUTTONS);
#ifndef CAR_RACE
    if (driving && (pressed & Z_TRIG)) {
        c->exitRequest = TRUE;
    }
#endif

    // steering: the wheels turn quickly to the stick; the car yaws by speed
    c->steer += (steerIn - c->steer) * 0.4f;
    speed = sqrtf(c->vel[0] * c->vel[0] + c->vel[2] * c->vel[2]);
    fx = sins(c->yaw);
    fz = coss(c->yaw);
    vf = c->vel[0] * fx + c->vel[2] * fz;
    if (c->grounded) {
        rate = CAR_STEER_RATE * MIN(1.0f, ABS(vf) / 22.0f) * (1.0f - CAR_STEER_TOP_LOSS * MIN(1.0f, ABS(vf) / CAR_TOP_SPEED));
        if (c->drifting) {
            rate *= CAR_DRIFT_STEER;
        }
        target = -c->steer * rate * (vf < 0.0f ? -1.0f : 1.0f);
        c->yawVel += (target - c->yawVel) * 0.45f;
    } else {
        c->yawVel *= 0.9f;
    }
    c->yaw += (s16) c->yawVel;

    // in the new heading: throttle, brakes, grip
    fx = sins(c->yaw);
    fz = coss(c->yaw);
    rx = -fz;
    rz = fx;
    vf = c->vel[0] * fx + c->vel[2] * fz;
    vr = c->vel[0] * rx + c->vel[2] * rz;
    c->braking = FALSE;
    if (c->grounded) {
#ifdef CAR_RACE
        if (c->warping || c->exitRequest || c->autoBrake) {
#else
        if (c->warping || c->exitRequest) {
#endif
            vf *= 0.86f;
            c->braking = TRUE;
        } else if ((down & A_BUTTON) && !(down & B_BUTTON)) {
            if (vf < -2.0f) {
                vf = MIN(0.0f, vf + CAR_BRAKE);
                c->braking = TRUE;
            } else {
#ifdef CAR_RACE
                // settles at the top speed (a boost's extra fades off again)
                top = CAR_TOP_SPEED * (c->drifting ? CAR_DRIFT_TOP : 1.0f) + c->topBonus;
                vf += CAR_ACCEL * MAX(-0.4f, 1.0f - vf / top);
#else
                top = CAR_TOP_SPEED * (c->drifting ? CAR_DRIFT_TOP : 1.0f);
                vf += CAR_ACCEL * MAX(0.08f, 1.0f - vf / top);
#endif
            }
        } else if (down & B_BUTTON) {
            if (vf > 2.0f) {
                vf = MAX(0.0f, vf - CAR_BRAKE);
                c->braking = TRUE;
            } else {
                vf = MAX(-CAR_REVERSE_TOP, vf - CAR_REVERSE_ACCEL);
            }
        } else {
            vf *= 0.992f;
            vf = vf > 0.0f ? MAX(0.0f, vf - CAR_ROLL_DRAG) : MIN(0.0f, vf + CAR_ROLL_DRAG);
        }
        if (c->drifting) {
            vf *= CAR_DRIFT_DRAG;
        }
#ifdef CAR_RACE
        if (c->boostAccel > 0.0f && !c->autoBrake) {
            vf += c->boostAccel;
        }
        if (c->held) {
            vf = 0.0f;
            vr = 0.0f;
            c->yawVel = 0.0f;
        }
#endif
        c->grip = approach_f32(c->grip, c->drifting ? CAR_DRIFT_GRIP : CAR_GRIP, 0.25f, 0.05f);
        vr *= c->grip;
        c->vel[0] = fx * vf + rx * vr;
        c->vel[2] = fz * vf + rz * vr;
    }
    c->fwdSpeed = vf;
    c->slip = vr;

    // move, in steps no longer than the wall radius allows, sliding along what's in the way
    n = (s32) (speed / 36.0f) + 1;
    for (i = 0; i < n; i++) {
        c->pos[0] += c->vel[0] / n;
        c->pos[2] += c->vel[2] / n;
        if (car_walls(&nx, &nz)) {
            vn = c->vel[0] * nx + c->vel[2] * nz;
            if (vn < 0.0f) {
                c->vel[0] -= nx * vn * 1.15f;
                c->vel[2] -= nz * vn * 1.15f;
                if (-vn > 22.0f && c->crashTimer == 0) {
                    c->vel[0] *= 0.6f;
                    c->vel[2] *= 0.6f;
                    car_crash(-vn, nx, nz);
                } else if (-vn > 6.0f) {
                    c->vel[0] *= 0.96f;
                    c->vel[2] *= 0.96f;
                }
                // the nose follows the wall a little
                c->yawVel += (fx * nz - fz * nx) * MIN(-vn, 40.0f) * 12.0f;
            }
        }
    }
    if (c->crashTimer > 0) {
        c->crashTimer--;
    }
    // (Earth 64) inside the map's square
    if (gE64.header != NULL) {
        f32 lim = gE64.header->halfExtent - CAR_HALF_LEN;
        for (i = 0; i < 3; i += 2) {
            if (c->pos[i] > lim || c->pos[i] < -lim) {
                c->pos[i] = c->pos[i] > 0.0f ? lim : -lim;
                c->vel[i] = 0.0f;
            }
        }
    }

    // the floor under the four wheels
    car_flat(CAR_TRACK, CAR_AXLE_F, &x, &z);
    hFL = floor_at(x, c->pos[1], z, &sFL);
    car_flat(-CAR_TRACK, CAR_AXLE_F, &x, &z);
    hFR = floor_at(x, c->pos[1], z, &sFR);
    car_flat(CAR_TRACK, CAR_AXLE_R, &x, &z);
    hRL = floor_at(x, c->pos[1], z, &sRL);
    car_flat(-CAR_TRACK, CAR_AXLE_R, &x, &z);
    hRR = floor_at(x, c->pos[1], z, &sRR);
    ground = find_floor(c->pos[0], c->pos[1] + CAR_STEP_UP, c->pos[2], &sC);
    if (sC == NULL) {
        // off the map: back to the last place it stood, stopped
        c->pos[0] = sSafePos[0];
        c->pos[1] = sSafePos[1];
        c->pos[2] = sSafePos[2];
        c->vel[0] = c->vel[2] = 0.0f;
        ground = find_floor(c->pos[0], c->pos[1] + CAR_STEP_UP, c->pos[2], &sC);
        if (sC == NULL) {
            return;
        }
        hFL = hFR = hRL = hRR = ground;
    }
    if (c->grounded) {
        sSafePos[0] = c->pos[0];
        sSafePos[1] = MAX(c->pos[1], ground);
        sSafePos[2] = c->pos[2];
    }
    // a wheel over a drop hangs no lower than the car's belly
    hFL = MAX(hFL, c->pos[1] - 80.0f);
    hFR = MAX(hFR, c->pos[1] - 80.0f);
    hRL = MAX(hRL, c->pos[1] - 80.0f);
    hRR = MAX(hRR, c->pos[1] - 80.0f);
    hF = (hFL + hFR) * 0.5f;
    hR = (hRL + hRR) * 0.5f;
    ground = MAX(ground, (hF + hR) * 0.5f);
    m->floor = sC;
    m->floorHeight = ground;

    // up and down: follow the road, fly off crests and ramps, land with a bump
    if (c->grounded) {
        predicted = c->pos[1] + c->vel[1] - CAR_GRAVITY;
        if (ground < predicted - CAR_LAUNCH_TOL && c->vel[1] > -2.0f) {
            c->grounded = FALSE;
            c->airTimer = 0;
        } else if (ground < c->pos[1] - 60.0f) {
            c->grounded = FALSE;               // off a ledge
            c->airTimer = 0;
            c->vel[1] = 0.0f;
        } else {
            // a slope carries its climb into the next frame (off the top of a ramp: a hop); a kerb or a
            // step is only a bump
            f32 dy = ground - c->pos[1];
            c->vel[1] = dy > 24.0f ? MAX(c->vel[1], 0.0f) : MAX(dy, -40.0f);
            c->pos[1] = ground;
        }
    }
    if (!c->grounded) {
        c->airTimer++;
        c->vel[1] = MAX(CAR_MAX_FALL, c->vel[1] - CAR_GRAVITY);
        c->pos[1] += c->vel[1];
        if (c->pos[1] <= ground) {
            if (c->vel[1] < -22.0f) {
                c->squash = 10;
                play_sound(SOUND_GENERAL_BIG_POUND, c->obj->header.gfx.cameraToObject);
                set_camera_shake_from_hit(c->vel[1] < -50.0f ? SHAKE_SMALL_DAMAGE : SHAKE_ATTACK);
                spawn_at(MODEL_NONE, bhvHorStarParticleSpawner, c->pos[0], ground, c->pos[2]);
            } else if (c->airTimer > 2) {
                play_sound(SOUND_ACTION_TERRAIN_LANDING + m->terrainSoundAddend, m->marioObj->header.gfx.cameraToObject);
            }
            c->pos[1] = ground;
            c->vel[1] = 0.0f;
            c->grounded = TRUE;
        }
    }

    // pitch and roll: from the wheels on the ground, nose-down in a long fall
    if (c->grounded) {
        target = -atan2s(CAR_AXLE_F - CAR_AXLE_R, hF - hR);
        c->pitch += (s16) ((s16) (target - c->pitch) * 0.45f);
        target = atan2s(2.0f * CAR_TRACK, (hFL + hRL) * 0.5f - (hFR + hRR) * 0.5f);
        c->roll += (s16) ((s16) (target - c->roll) * 0.45f);
    } else {
        target = -atan2s(MAX(speed, 20.0f), c->vel[1]) / 2;
        c->pitch += (s16) ((s16) (target - c->pitch) * 0.08f);
        c->roll = (s16) (c->roll * 0.9f);
    }
    // body roll in the turns, a squat under braking (visual only)
    c->bodyRoll = (s16) (c->yawVel * speed * 0.012f);
    c->pitch = CLAMP(c->pitch, -0x1800, 0x1800);
    c->roll = CLAMP(c->roll, -0x1400, 0x1400);

    // the wheels
    c->wheelSpin += (s16) (vf * 290.0f);
    c->steerAngle = (s16) (-c->steer * 0x1600);

    // water or a bottomless fall: the car is lost (it comes back at its parking spot)
    if (c->pos[1] < find_water_level(c->pos[0], c->pos[2]) - 60.0f) {
        c->sunk = TRUE;
    }
}

static void car_effects(struct MarioState *m) {
    struct ShCar *c = &CAR_STATE;
    f32 speed = sqrtf(c->vel[0] * c->vel[0] + c->vel[2] * c->vel[2]);
    f32 rev;
    f32 slip = ABS(c->slip);
    Vec3f p;

    // engine: the riding-shell rumble, pitched by the revs
    // three gears: the revs climb through each and drop at the shift
    speed = ABS(c->fwdSpeed);
    if (speed < 32.0f) {
        rev = 34.0f + speed / 32.0f * 150.0f;
    } else if (speed < 62.0f) {
        rev = 90.0f + (speed - 32.0f) / 30.0f * 120.0f;
    } else {
        rev = 130.0f + (speed - 62.0f) / 38.0f * 110.0f;
    }
    if (c->drifting || (c->grounded && ABS(c->slip) > 14.0f)) {
        rev += 30.0f;                         // wheelspin
    }
#ifdef CAR_RACE
    if (c->held && (m->controller->buttonDown & A_BUTTON)) {
        rev = 190.0f + (f32) (gGlobalTimer % 5) * 6.0f;     // revving on the grid
    }
#endif
    c->rpm += (rev - c->rpm) * 0.35f;
    // (Earth 64: the engine, the tyres and the horn are e64_sound.c's, from what the car does)
    e64_sound_car(c->fwdSpeed, c->slip,
                  ((m->controller->buttonDown & A_BUTTON) && !(m->controller->buttonDown & B_BUTTON) && !c->exitRequest ? E64_CAR_THROTTLE : 0)
                  | (c->braking ? E64_CAR_BRAKE : 0) | (c->drifting ? E64_CAR_DRIFT : 0)
                  | (c->grounded ? E64_CAR_GROUND : 0) | (c->hornTimer > 0 ? E64_CAR_HORN : 0));
    // tyres: squeal and smoke in drifts and hard slides, wheelspin off the line
    speed = sqrtf(c->vel[0] * c->vel[0] + c->vel[2] * c->vel[2]);
    if (c->grounded && (slip > 9.0f || (c->drifting && speed > 20.0f)
                        || ((m->controller->buttonDown & A_BUTTON) && c->fwdSpeed > 0.0f && c->fwdSpeed < 18.0f))) {
        if (++c->smokeTimer >= 2) {
            c->smokeTimer = 0;
            car_to_world(CAR_TRACK, 8.0f, CAR_AXLE_R, p);
            spawn_at(MODEL_SMOKE, bhvWhitePuffSmoke, p[0], p[1], p[2]);
            car_to_world(-CAR_TRACK, 8.0f, CAR_AXLE_R, p);
            spawn_at(MODEL_SMOKE, bhvWhitePuffSmoke, p[0], p[1], p[2]);
        }
    }
    // horn: sounding while hornTimer runs (e64_sound.c)
    if (c->hornTimer > 0) {
        c->hornTimer--;
    }
    // lights: brake lights when slowing (or the Z stop), else on
    c->obj->oAnimState = c->braking ? 2 : 1;
    // the landing squash
    if (c->squash > 0) {
        f32 s = sins(c->squash * 0x1400) * c->squash * 0.012f;
        c->obj->header.gfx.scale[1] = 1.0f - s;
        c->obj->header.gfx.scale[0] = c->obj->header.gfx.scale[2] = 1.0f + s * 0.5f;
        c->squash--;
    } else {
        vec3f_set(c->obj->header.gfx.scale, 1.0f, 1.0f, 1.0f);
    }
}

/* ------------------------------------------------------------------------------------ camera, HUD */

static s32 car_camera(struct Camera *cam) {
    struct ShCar *c = &CAR_STATE;
    struct MarioState *m = gMarioState;
    Vec3f focus, pos, eye;
    f32 speed, dist, height, clear, len, dx, dy, dz, ahead;
    s16 want;

    if (c->obj == NULL || m->action != ACT_SH_DRIVE) {
        return FALSE;
    }
    speed = ABS(c->fwdSpeed);
    if (!c->camInit) {
        c->camInit = TRUE;
        c->camYaw = atan2s(gLakituState.curFocus[2] - gLakituState.curPos[2], gLakituState.curFocus[0] - gLakituState.curPos[0]);
        vec3f_copy(c->camFocus, gLakituState.curFocus);
        c->camDist = 600.0f;
    }
    // behind the car's heading (also when reversing: C-down looks back), lagging a little
    want = c->yaw;
    if (c->lookBack) {
        want = c->yaw + 0x8000;
    }
    want += c->camSwing;
    c->camYaw += (s16) ((s16) (want - c->camYaw) * (c->lookBack ? 0.5f : 0.14f));
    // pulls back and up with speed, looks ahead in the direction of travel
    dist = CAR_CAM_DIST + speed * CAR_CAM_DIST_K;
    c->camDist += (dist - c->camDist) * 0.08f;
    height = CAR_CAM_H + speed * CAR_CAM_H_K;
    ahead = 60.0f + c->fwdSpeed * 3.0f;
    focus[0] = c->pos[0] + sins(c->yaw) * ahead + c->vel[0] * 1.5f;
    focus[1] = c->pos[1] + CAR_CAM_FOCUS_H;
    focus[2] = c->pos[2] + coss(c->yaw) * ahead + c->vel[2] * 1.5f;
    c->camFocus[0] += (focus[0] - c->camFocus[0]) * 0.5f;
    c->camFocus[1] += (focus[1] - c->camFocus[1]) * 0.3f;
    c->camFocus[2] += (focus[2] - c->camFocus[2]) * 0.5f;
    pos[0] = c->pos[0] - sins(c->camYaw) * c->camDist;
    pos[1] = c->pos[1] + height;
    pos[2] = c->pos[2] - coss(c->camYaw) * c->camDist;
    // never inside a wall: pull in to what's clear between the car and the camera
    eye[0] = c->pos[0];
    eye[1] = c->pos[1] + 140.0f;
    eye[2] = c->pos[2];
    dx = pos[0] - eye[0];
    dy = pos[1] - eye[1];
    dz = pos[2] - eye[2];
    len = sqrtf(dx * dx + dy * dy + dz * dz);
    clear = e64_ray_clear_distance(eye, pos);
    if (clear < len && len > 1.0f) {
        clear = MAX(160.0f, clear - 70.0f);
        pos[0] = eye[0] + dx / len * clear;
        pos[1] = eye[1] + dy / len * clear;
        pos[2] = eye[2] + dz / len * clear;
    }
    vec3f_copy(cam->pos, pos);
    vec3f_copy(cam->focus, c->camFocus);
    cam->yaw = cam->nextYaw = atan2s(pos[2] - c->camFocus[2], pos[0] - c->camFocus[0]);
    // a wider view at speed
    sFOVState.fov = CAR_CAM_FOV + MIN(speed, CAR_TOP_SPEED) * CAR_CAM_FOV_K;
    gLakituState.posHSpeed = gLakituState.posVSpeed = 1.0f;
    gLakituState.focHSpeed = gLakituState.focVSpeed = 1.0f;
    return TRUE;
}

/* the wheels roll and steer, the steering wheel turns: a GEO_ASM above each wheel's rotation node
   (courses/car/models.py sportscar wheels_asm), its parameter the part (0-3 wheels, 4 the steering wheel) */
static void car_wheel_node(struct GraphNode *node, s16 spin, s16 steer) {
    struct GraphNodeGenerated *gen = (struct GraphNodeGenerated *) node;
    struct GraphNodeRotation *rot = (struct GraphNodeRotation *) node->next;
    s32 idx = gen->parameter;

    if (idx < 4) {
        // (the right-hand wheels, 1 and 3, are the left one turned round)
        rot->rotation[0] = (idx & 1) ? -spin : spin;
        rot->rotation[1] = (idx < 2 ? steer : 0) + ((idx & 1) ? 0x8000 : 0);
        rot->rotation[2] = 0;
    } else {
        rot->rotation[0] = 0;
        rot->rotation[1] = 0;
        rot->rotation[2] = steer * 3;
    }
}

