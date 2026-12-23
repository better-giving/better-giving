/**
 * how wide red hat text draws the words on the first step that no sheet can measure: the page's own
 * captions under the suggested amounts, the contribution row's ask and the line under it, and the
 * trigger's words. red hat text is the face the
 * deployment's own donor pages set the card in (packages/operator/src/styles/fonts.css), and those
 * pages are the ones that reserve `firstStepHeight` (./reservation.ts) before the element upgrades.
 * a pasted snippet on a page in another face reserves the fixed height and reads none of this.
 *
 * whole pixels at the size each table is taken at, which is how chromium advances the face there, so
 * a table does not scale to another size: each character's own advance and what the face's kerning
 * does to each pair of them. "the face the
 * reckoning measures words in" in ../element.browser.spec.ts holds every number here to the face.
 * the tables were measured in chromium on linux, and a platform that lays text out differently can
 * wrap any of these words a row past what they count.
 */

/** the size the captions, the contribution's ask and the trigger's words are set at, at a 16px root. */
export const FACE_SIZE = 14;

/** the size the line under the contribution is set at, at a 16px root. */
export const NOTE_FACE_SIZE = 12;

/** a size and a weight the tables below are taken at. */
export type Face = `${typeof FACE_SIZE}/${400 | 500}` | `${typeof NOTE_FACE_SIZE}/${400 | 600}`;

/** `Choose another payment method` (`TRIGGER_LABEL` in ../methods.ts), at 600. */
export const TRIGGER_LABEL_WIDTH = 226;

/** the first printable ASCII character, the one each table below starts at. */
const FIRST = 32;

/** the advance of each printable ASCII character, space to tilde, in each face. */
const ADVANCES: Readonly<Record<Face, readonly number[]>> = {
	'14/400': [
		3, 3, 5, 10, 8, 10, 9, 3, 6, 6, 6, 8, 4, 6, 4, 7, 9, 4, 8, 8, 9, 8, 8, 8, 8, 9, 4, 4, 8, 8, 8,
		7, 11, 9, 9, 10, 10, 9, 9, 11, 10, 4, 8, 9, 9, 12, 10, 11, 9, 11, 9, 9, 9, 10, 9, 13, 9, 9, 8,
		5, 7, 5, 8, 6, 8, 7, 8, 7, 8, 8, 5, 8, 8, 3, 3, 7, 3, 12, 8, 8, 8, 8, 5, 6, 5, 8, 7, 10, 7, 7,
		6, 6, 4, 6, 8
	],
	'14/500': [
		3, 3, 6, 10, 8, 11, 10, 3, 6, 6, 7, 8, 4, 6, 4, 7, 9, 5, 8, 8, 9, 8, 8, 8, 8, 9, 4, 4, 8, 8, 8,
		7, 11, 10, 10, 10, 10, 9, 9, 11, 10, 4, 9, 9, 9, 12, 11, 11, 10, 11, 9, 9, 9, 10, 10, 13, 10,
		10, 9, 5, 7, 5, 8, 7, 8, 8, 9, 7, 9, 8, 6, 9, 8, 4, 4, 8, 4, 12, 8, 8, 9, 9, 6, 7, 6, 8, 8, 10,
		7, 8, 7, 6, 4, 6, 8
	],
	'12/400': [
		3, 3, 4, 8, 7, 9, 8, 3, 5, 5, 5, 7, 3, 5, 3, 6, 8, 4, 7, 7, 7, 7, 7, 7, 7, 7, 3, 3, 7, 7, 7, 6,
		9, 8, 8, 9, 9, 7, 7, 10, 9, 3, 7, 7, 7, 10, 9, 10, 8, 10, 8, 7, 7, 9, 8, 11, 8, 8, 7, 4, 6, 4,
		7, 5, 7, 6, 7, 6, 7, 7, 4, 7, 7, 3, 3, 6, 3, 10, 7, 7, 7, 7, 4, 5, 5, 7, 6, 8, 6, 6, 6, 5, 3, 5,
		7
	],
	'12/600': [
		3, 3, 6, 9, 7, 10, 8, 3, 5, 5, 6, 7, 3, 6, 3, 6, 8, 4, 7, 7, 8, 7, 7, 7, 7, 8, 3, 3, 7, 7, 7, 6,
		10, 9, 9, 9, 9, 8, 8, 10, 9, 4, 8, 8, 8, 11, 9, 10, 8, 10, 8, 8, 8, 9, 9, 12, 9, 9, 7, 5, 6, 5,
		7, 6, 7, 7, 8, 6, 8, 7, 5, 8, 7, 3, 3, 7, 3, 11, 7, 7, 8, 8, 5, 6, 5, 7, 7, 9, 7, 7, 6, 5, 4, 5,
		7
	]
};

/**
 * what the face takes off or adds to a pair of printable characters drawn side by side, in each
 * face: each entry is the pair and then its adjustment in px, and a pair not listed is drawn at
 * its two advances. a space is in no pair.
 */
const KERNING: Readonly<Record<Face, string>> = {
	'14/400':
		'&7-1 &T-1 &V-1 &Y-1 *,-1 *.-1 *4-1 *A-1 *J-2 +7-1 +J-1 +Y-1 ,*-1 ,1-1 ,7-1 ,?-1 ,C-1 ,G-1 ,O-1 ,Q-1 ,T-2 ,V-1 ,W-1 ,Y-2 ,f-1 ,t-1 ,v-1 ,y-1 -7-1 -J-1 -Y-1 .*-1 .1-1 .7-1 .?-1 .C-1 .G-1 .O-1 .Q-1 .T-2 .V-1 .W-1 .Y-2 .f-1 .t-1 .v-1 .y-1 //-2 /4-1 /8-1 /A-1 /C-1 /G-1 /J-2 /O-1 /Q-1 /a-1 /c-1 /d-1 /e-1 /f-1 /g-1 /m-1 /n-1 /o-1 /p-1 /q-1 /r-1 /s-1 /t-1 /u-1 /v-1 /x-1 /y-1 /z-1 3\\-1 4?-1 4\\-1 5*-1 6*-1 7,-2 7.-2 7/-1 74-1 7@-1 8\\-1 ?,-2 ?.-2 @7-1 @T-1 @V-1 @Y-1 A*-1 A?-1 AT-2 AV-1 AW-1 AY-2 A\\-2 Af-1 At-1 Av-1 Aw-1 Ay-1 BY-1 B\\-1 D,-1 D.-1 DT-1 DX-1 DY-1 D\\-1 EC-1 EG-1 EO-1 EQ-1 F&-1 F+-1 F,-2 F--1 F.-2 F/-2 F@-1 FA-2 FC-1 FG-1 FJ-2 FO-1 FQ-1 F_-1 Fa-1 Fc-1 Fd-1 Fe-1 Fg-1 Fm-1 Fn-1 Fo-1 Fp-1 Fq-1 Fr-1 Fs-1 Fu-1 Fx-1 G,-1 G.-1 GV-1 GX-1 GY-1 G\\-1 KC-1 KG-1 KO-1 KQ-1 Kc-1 Kd-1 Ke-1 Kf-1 Kg-1 Ko-1 Kq-1 Kt-1 Kv-1 Kw-1 Ky-1 L*-2 L?-1 LC-1 LG-1 LO-1 LQ-1 LT-2 LV-2 LW-1 LY-2 L\\-3 Lf-1 Lt-1 Lv-1 Ly-1 O,-1 O.-1 OT-1 OX-1 OY-1 O\\-1 P&-1 P,-2 P.-2 P/-2 P@-1 PA-1 PJ-2 PX-1 PY-1 P_-1 Pc-1 Pd-1 Pe-1 Pg-1 Po-1 Pq-1 Q,-1 Q.-1 QT-1 QX-1 QY-1 Q\\-1 T&-1 T,-2 T.-2 T/-1 T@-1 TA-2 TC-1 TG-1 TJ-2 TO-1 TQ-1 Ta-1 Tc-1 Td-1 Te-1 Tg-1 Tm-1 Tn-1 To-1 Tp-1 Tq-1 Tr-1 Ts-1 Tu-1 Tv-1 Tw-1 Tx-1 Ty-1 Tz-1 V,-1 V.-1 V/-1 V@-1 VA-1 VJ-2 V_-1 Va-1 Vc-1 Vd-1 Ve-1 Vg-1 Vo-1 Vq-1 Vs-1 Vu-1 W,-1 W.-1 WA-1 WJ-1 Wa-1 Wc-1 Wd-1 We-1 Wg-1 Wo-1 Wq-1 Xf-1 Xt-1 Xv-1 Xw-1 Xy-1 Y&-1 Y+-1 Y,-2 Y--1 Y.-2 Y/-1 Y@-1 YA-2 YC-1 YG-1 YJ-2 YO-1 YQ-1 Ya-1 Yc-1 Yd-1 Ye-1 Yf-1 Yg-1 Ym-1 Yn-1 Yo-1 Yp-1 Yq-1 Yr-1 Ys-1 Yt-1 Yu-1 Yv-1 Yw-1 Yx-1 Yy-1 Yz-1 \\1-1 \\T-1 \\V-1 \\Y-1 \\\\-2 \\f-1 \\j2 \\t-1 \\v-1 \\y1 _V-1 _f-1 _j1 _t-1 a?-1 aT-1 aY-1 a\\-1 b?-1 bT-1 bV-1 bW-1 bX-1 bY-1 b\\-1 bx-1 cT-1 c\\-1 e?-1 eT-1 eV-1 eY-1 e\\-1 f,-1 f.-1 f/-1 fA-1 fJ-1 gT-1 gY-1 g\\-1 h?-1 hT-1 hY-1 h\\-1 kT-1 kY-1 k\\-1 kc-1 kd-1 ke-1 kg-1 ko-1 kq-1 m?-1 mT-1 mY-1 m\\-1 n?-1 nT-1 nY-1 n\\-1 o?-1 oT-1 oV-1 oW-1 oX-1 oY-1 o\\-1 ox-1 p?-1 pT-1 pV-1 pW-1 pX-1 pY-1 p\\-1 px-1 qT-1 qY-1 q\\-1 r,-1 r.-1 r/-1 r\\-1 sT-1 sY-1 s\\-1 t\\-1 uT-1 uY-1 u\\-1 v,-1 v.-1 v/-1 vA-1 vT-1 vX-1 vY-1 v_-1 wA-1 wT-1 wX-1 wY-1 w\\-1 xT-1 xY-1 x\\-1 y,-1 y.-1 y/-1 yA-1 yT-1 yX-1 yY-1 y_-1 zT-1 zY-1 z\\-1',
	'14/500':
		'&7-1 &T-1 &V-1 &Y-1 (j1 *4-1 *A-1 *J-1 +7-1 +Y-1 ,1-1 ,7-1 ,?-1 ,C-1 ,G-1 ,O-1 ,Q-1 ,T-1 ,V-1 ,W-1 ,Y-1 ,f-1 ,t-1 ,v-1 ,y-1 -7-1 -Y-1 .1-1 .7-1 .?-1 .C-1 .G-1 .O-1 .Q-1 .T-1 .V-1 .W-1 .Y-1 .f-1 .t-1 .v-1 .y-1 //-2 /4-1 /8-1 /A-1 /C-1 /G-1 /J-2 /O-1 /Q-1 /a-1 /c-1 /d-1 /e-1 /f-1 /g-1 /m-1 /n-1 /o-1 /p-1 /q-1 /r-1 /s-1 /t-1 /u-1 /v-1 /x-1 /z-1 3\\-1 4*-1 4?-1 4\\-1 5*-1 6*-1 7,-2 7.-2 7/-1 74-1 7@-1 8\\-1 ?,-2 ?.-2 @7-1 @T-1 @V-1 @Y-1 A*-1 A?-1 AT-2 AV-1 AW-1 AY-2 A\\-2 Af-1 At-1 Av-1 Aw-1 Ay-1 BY-1 B\\-1 D,-1 D.-1 DT-1 DX-1 DY-1 D\\-1 EC-1 EG-1 EO-1 EQ-1 F&-1 F+-1 F,-2 F--1 F.-2 F/-2 F@-1 FA-2 FC-1 FG-1 FJ-2 FO-1 FQ-1 F_-1 Fa-1 Fc-1 Fd-1 Fe-1 Fg-1 Fm-1 Fn-1 Fo-1 Fp-1 Fq-1 Fr-1 Fs-1 Fu-1 G,-1 G.-1 GV-1 GX-1 GY-1 G\\-1 Kc-1 Kd-1 Ke-1 Kf-1 Kg-1 Ko-1 Kq-1 Kt-1 Kv-1 Kw-1 Ky-1 L*-2 L?-1 LC-1 LG-1 LO-1 LQ-1 LT-2 LV-2 LW-1 LY-2 L\\-3 Lf-1 Lt-1 Lv-1 Lw-1 Ly-1 O,-1 O.-1 OT-1 OX-1 OY-1 O\\-1 P&-1 P,-2 P.-2 P/-2 P@-1 PA-1 PJ-2 PX-1 PY-1 P_-1 Pc-1 Pd-1 Pe-1 Pg-1 Po-1 Pq-1 Q,-1 Q.-1 QT-1 QX-1 QY-1 Q\\-1 T&-1 T,-1 T.-1 T/-1 T@-1 TA-2 TC-1 TG-1 TJ-2 TO-1 TQ-1 Ta-1 Tc-1 Td-1 Te-1 Tg-1 Tm-1 Tn-1 To-1 Tp-1 Tq-1 Tr-1 Ts-1 Tu-1 Tv-1 Tw-1 Tx-1 Ty-1 V,-1 V.-1 V/-1 V@-1 VA-1 VJ-2 V_-1 Va-1 Vc-1 Vd-1 Ve-1 Vg-1 Vo-1 Vq-1 Vs-1 Vu-1 W,-1 W.-1 WA-1 WJ-1 Wa-1 Wc-1 Wd-1 We-1 Wg-1 Wo-1 Wq-1 Xf-1 Xt-1 Xv-1 Xw-1 Xy-1 Y&-1 Y+-1 Y,-1 Y--1 Y.-1 Y/-1 Y@-1 YA-2 YC-1 YG-1 YJ-2 YO-1 YQ-1 Ya-1 Yc-2 Yd-2 Ye-2 Yf-1 Yg-2 Ym-1 Yn-1 Yo-2 Yp-1 Yq-2 Yr-1 Ys-1 Yt-1 Yu-1 Yv-1 Yw-1 Yx-1 Yy-1 Yz-1 [j1 \\1-1 \\T-1 \\V-1 \\Y-1 \\\\-2 \\f-1 \\j2 \\t-1 \\v-1 \\y1 _V-1 _f-1 _j1 _t-1 a?-1 aT-1 aY-1 a\\-1 b?-1 bT-1 bV-1 bW-1 bX-1 bY-2 b\\-1 bx-1 cT-1 c\\-1 e?-1 eT-1 eV-1 eY-1 e\\-1 f,-1 f.-1 f/-1 fA-1 fJ-1 fi-1 fl-1 gT-1 gY-1 g\\-1 h?-1 hT-1 hY-1 h\\-1 kT-1 kY-1 k\\-1 kc-1 kd-1 ke-1 kg-1 ko-1 kq-1 m?-1 mT-1 mY-1 m\\-1 n?-1 nT-1 nY-1 n\\-1 o?-1 oT-1 oV-1 oW-1 oX-1 oY-2 o\\-1 ox-1 p?-1 pT-1 pV-1 pW-1 pX-1 pY-2 p\\-1 px-1 qT-1 qY-1 q\\-1 r,-1 r.-1 r/-1 r\\-1 sT-1 sV-1 sY-1 s\\-1 t\\-1 uT-1 uY-1 u\\-1 v,-1 v.-1 v/-1 vA-1 vT-1 vX-1 vY-1 v_-1 wA-1 wT-1 wX-1 wY-1 w\\-1 xT-1 xY-1 x\\-1 y,-1 y.-1 y/-1 yA-1 yT-1 yX-1 yY-1 y_-1 zY-1 z\\-1 {j1',
	'12/400':
		'&7-1 &T-1 &V-1 &Y-1 *4-1 *A-1 *J-1 ,1-1 ,?-1 ,T-1 ,V-1 ,W-1 ,Y-1 ,f-1 ,t-1 ,v-1 ,y-1 .1-1 .?-1 .T-1 .V-1 .W-1 .Y-1 .f-1 .t-1 .v-1 .y-1 //-2 /4-1 /8-1 /A-1 /J-2 /a-1 /c-1 /d-1 /e-1 /f-1 /g-1 /m-1 /n-1 /o-1 /p-1 /q-1 /r-1 /s-1 /t-1 /u-1 /x-1 /y-1 /z-1 4\\-1 5*-1 6*-1 7,-1 7.-1 7/-1 74-1 7@-1 ?,-2 ?.-2 @7-1 @T-1 @Y-1 A*-1 A?-1 AT-1 AV-1 AY-1 A\\-1 Af-1 At-1 Av-1 Ay-1 DT-1 DX-1 DY-1 F&-1 F,-2 F.-2 F/-1 F@-1 FA-1 FJ-2 F_-1 Fa-1 Fc-1 Fd-1 Fe-1 Fg-1 Fm-1 Fn-1 Fo-1 Fp-1 Fq-1 Fr-1 Fs-1 GX-1 GY-1 KC-1 KG-1 KO-1 KQ-1 Kv-1 Kw-1 Ky-1 L*-1 L?-1 LC-1 LG-1 LO-1 LQ-1 LT-2 LV-2 LW-1 LY-2 L\\-2 Lf-1 Lt-1 Lv-1 Ly-1 OT-1 OX-1 OY-1 P,-2 P.-2 P/-1 P@-1 PA-1 PJ-2 PX-1 P_-1 Pc-1 Pd-1 Pe-1 Pg-1 Po-1 Pq-1 QT-1 QX-1 QY-1 T&-1 T,-1 T.-1 T/-1 T@-1 TA-1 TC-1 TG-1 TJ-2 TO-1 TQ-1 Ta-1 Tc-1 Td-1 Te-1 Tg-1 Tm-1 Tn-1 To-1 Tp-1 Tq-1 Tr-1 Ts-1 Tv-1 Tw-1 Ty-1 Tz-1 V,-1 V.-1 V/-1 VA-1 VJ-1 Va-1 Vc-1 Vd-1 Ve-1 Vg-1 Vo-1 Vq-1 Vs-1 W,-1 W.-1 WJ-1 Xf-1 Xt-1 Xv-1 Xw-1 Xy-1 Y&-1 Y,-1 Y.-1 Y/-1 Y@-1 YA-1 YC-1 YG-1 YJ-1 YO-1 YQ-1 Ya-1 Yc-1 Yd-1 Ye-1 Yf-1 Yg-1 Ym-1 Yn-1 Yo-1 Yp-1 Yq-1 Yr-1 Ys-1 Yt-1 Yu-1 Yv-1 Yw-1 Yx-1 Yy-1 Yz-1 \\T-1 \\V-1 \\Y-1 \\\\-2 \\j1 \\v-1 \\y1 _j1 aT-1 aY-1 a\\-1 b?-1 bT-1 bV-1 bY-1 b\\-1 cT-1 c\\-1 e?-1 eT-1 eV-1 eY-1 e\\-1 f,-1 f.-1 f/-1 gT-1 gY-1 g\\-1 hT-1 hY-1 h\\-1 k\\-1 mT-1 mY-1 m\\-1 nT-1 nY-1 n\\-1 o?-1 oT-1 oV-1 oY-1 o\\-1 p?-1 pT-1 pV-1 pY-1 p\\-1 qT-1 qY-1 q\\-1 r,-1 r.-1 r/-1 r\\-1 sT-1 sY-1 s\\-1 t\\-1 uT-1 uY-1 u\\-1 v,-1 v.-1 v/-1 vA-1 vT-1 vX-1 vY-1 wT-1 wX-1 wY-1 x\\-1 y,-1 y.-1 y/-1 yA-1 yT-1 yX-1 yY-1 zT-1 zY-1 z\\-1',
	'12/600':
		'&7-1 &T-1 &V-1 &Y-1 (J-1 (j1 *4-1 *A-1 *J-1 ,1-1 ,7-1 ,?-1 ,T-1 ,V-1 ,W-1 ,Y-1 ,f-1 ,t-1 ,v-1 ,y-1 .1-1 .7-1 .?-1 .T-1 .V-1 .W-1 .Y-1 .f-1 .t-1 .v-1 .y-1 //-2 /4-1 /8-1 /A-1 /J-2 /a-1 /c-1 /d-1 /e-1 /g-1 /m-1 /n-1 /o-1 /p-1 /q-1 /r-1 /s-1 /u-1 /z-1 4\\-1 7,-1 7.-1 7/-1 74-1 7@-1 ?,-1 ?.-1 @7-1 @T-1 @Y-1 A*-1 A?-1 AT-1 AV-1 AW-1 AY-1 A\\-1 Af-1 At-1 Av-1 Ay-1 B\\-1 DX-1 DY-1 F&-1 F,-2 F.-2 F/-1 F@-1 FA-1 FJ-2 F_-1 Fa-1 Fc-1 Fd-1 Fe-1 Fg-1 Fm-1 Fn-1 Fo-1 Fp-1 Fq-1 Fr-1 Fs-1 GX-1 GY-1 G\\-1 Kc-1 Kd-1 Ke-1 Kf-1 Kg-1 Ko-1 Kq-1 Kt-1 Kv-1 Kw-1 Ky-1 L*-1 L?-1 LC-1 LG-1 LO-1 LQ-1 LT-2 LV-2 LW-1 LY-2 L\\-2 Lf-1 Lt-1 Lv-1 Lw-1 Ly-1 OX-1 OY-1 P,-2 P.-2 P/-1 PA-1 PJ-2 PX-1 P_-1 Pc-1 Pd-1 Pe-1 Pg-1 Po-1 Pq-1 QX-1 QY-1 T,-1 T.-1 T/-1 T@-1 TA-1 TJ-2 Ta-1 Tc-1 Td-1 Te-1 Tg-1 To-1 Tq-1 Ts-1 V,-1 V.-1 V/-1 VA-1 VJ-1 Va-1 Vc-1 Vd-1 Ve-1 Vg-1 Vo-1 Vq-1 Vs-1 W,-1 W.-1 WA-1 WJ-1 XC-1 XG-1 XO-1 XQ-1 Xf-1 Xt-1 Xv-1 Xw-1 Xy-1 Y&-1 Y,-1 Y.-1 Y/-1 Y@-1 YA-1 YC-1 YG-1 YJ-2 YO-1 YQ-1 Ya-1 Yc-1 Yd-1 Ye-1 Yf-1 Yg-1 Ym-1 Yn-1 Yo-1 Yp-1 Yq-1 Yr-1 Ys-1 Yt-1 Yu-1 Yv-1 Yw-1 Yx-1 Yy-1 Yz-1 [J-1 [j1 \\1-1 \\T-1 \\V-1 \\Y-1 \\\\-2 \\f-1 \\j2 \\t-1 \\v-1 \\y1 _j1 aT-1 aY-1 a\\-1 b?-1 bT-1 bV-1 bX-1 bY-1 b\\-1 cT-1 c\\-1 e?-1 eT-1 eV-1 eY-1 e\\-1 f,-1 f.-1 f/-1 gY-1 g\\-1 hT-1 hY-1 h\\-1 k\\-1 mT-1 mY-1 m\\-1 nT-1 nY-1 n\\-1 o?-1 oT-1 oV-1 oX-1 oY-1 o\\-1 p?-1 pT-1 pV-1 pX-1 pY-1 p\\-1 qY-1 q\\-1 r,-1 r.-1 r/-1 r\\-1 sT-1 sV-1 sY-1 s\\-1 t\\-1 uY-1 u\\-1 v,-1 v.-1 v/-1 vA-1 vX-1 vY-1 wX-1 wY-1 x\\-1 y,-1 y.-1 y/-1 yA-1 yX-1 yY-1 zY-1 z\\-1 {J-1 {j1'
};

const kerned = new Map<Face, ReadonlyMap<string, number>>();

/** every pair `KERNING` lists in `face` and its adjustment, read out of it on the first call. */
export function kernedPairs(face: Face): ReadonlyMap<string, number> {
	let pairs = kerned.get(face);
	if (pairs === undefined) {
		pairs = new Map(
			KERNING[face].split(' ').map((entry) => [entry.slice(0, 2), Number(entry.slice(2))])
		);
		kerned.set(face, pairs);
	}
	return pairs;
}

/** the weights a caption can be drawn at. */
export type FaceWeight = 400 | 500;

export function isFaceWeight(weight: number): weight is FaceWeight {
	return `${FACE_SIZE}/${weight}` in ADVANCES;
}

/** the size `face`'s table is taken at. */
export function sizeOf(face: Face): number {
	return Number(face.slice(0, face.indexOf('/')));
}

/**
 * `text`'s width in px in `face`: its advances and its kerned pairs. a character
 * outside the tables counts as the widest one in them, so a caption in other letters is counted wide
 * rather than short.
 */
export function textWidth(text: string, face: Face): number {
	const table = ADVANCES[face];
	const pairs = kernedPairs(face);
	const widest = Math.max(...table);
	let width = 0;
	let before = '';
	for (const char of text) {
		width +=
			(table[(char.codePointAt(0) ?? 0) - FIRST] ?? widest) + (pairs.get(before + char) ?? 0);
		before = char;
	}
	return width;
}

/** every character the tables hold, in order, for the spec that measures them. */
export const MEASURED = Array.from({ length: ADVANCES['14/400'].length }, (_, at) =>
	String.fromCharCode(FIRST + at)
).join('');
