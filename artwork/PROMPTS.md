# 鲸鱼娘立绘

两种画风各有十三张独立的透明 WebP。每张图由 ChatGPT 内置图像工具单独改绘，使用透明背景。原设、二次设计、图像参考及许可见[来源与修改记录](deepseek-whale/CREDITS.txt)。

| 画风 | 目录 | 原有画布 | 动作差分画布 | 上下留白 |
| --- | --- | --- | --- | --- |
| 动漫立绘 | [anime](deepseek-whale/anime) | 960 × 1500 | 944 × 1500 | 各约 15 px |
| Q 版 | [chibi](deepseek-whale/chibi) | 920 × 1250 | 904 × 1250 | 各约 13 px |

同一画风保持相同的画布高度，新增动作左右各少 8 像素透明留白。按可见轮廓等比缩放，脚底中心对准画布中线，清除透明区残留的微弱噪点后以无损 WebP 编码。[角色清单](deepseek-whale/character.json)直接引用整张图。替换同名动作时无需调整裁剪坐标。

| 站姿 | 微笑 | 整理头发 | 思考 | 观察 | 询问 | 完成 |
| --- | --- | --- | --- | --- | --- | --- |
| ![动漫站姿](deepseek-whale/anime/base.webp) | ![动漫微笑](deepseek-whale/anime/smile.webp) | ![动漫整理头发](deepseek-whale/anime/hair.webp) | ![动漫思考](deepseek-whale/anime/ponder.webp) | ![动漫观察](deepseek-whale/anime/observe.webp) | ![动漫询问](deepseek-whale/anime/wait.webp) | ![动漫完成](deepseek-whale/anime/done.webp) |
| ![Q 版站姿](deepseek-whale/chibi/base.webp) | ![Q 版微笑](deepseek-whale/chibi/smile.webp) | ![Q 版整理头发](deepseek-whale/chibi/hair.webp) | ![Q 版思考](deepseek-whale/chibi/ponder.webp) | ![Q 版观察](deepseek-whale/chibi/observe.webp) | ![Q 版询问](deepseek-whale/chibi/wait.webp) | ![Q 版完成](deepseek-whale/chibi/done.webp) |

| 深入思考 | 阅读 | 书写 | 操作终端 | 协作 | 响指 |
| --- | --- | --- | --- | --- | --- |
| ![动漫深入思考](deepseek-whale/anime/reflect.webp) | ![动漫阅读](deepseek-whale/anime/reading.webp) | ![动漫书写](deepseek-whale/anime/writing.webp) | ![动漫操作终端](deepseek-whale/anime/terminal.webp) | ![动漫协作](deepseek-whale/anime/communicate.webp) | ![动漫响指](deepseek-whale/anime/snap.webp) |
| ![Q 版深入思考](deepseek-whale/chibi/reflect.webp) | ![Q 版阅读](deepseek-whale/chibi/reading.webp) | ![Q 版书写](deepseek-whale/chibi/writing.webp) | ![Q 版操作终端](deepseek-whale/chibi/terminal.webp) | ![Q 版协作](deepseek-whale/chibi/communicate.webp) | ![Q 版响指](deepseek-whale/chibi/snap.webp) |

## 参考图

微笑、整理头发、思考、抱臂观察、询问和完成使用[初版同画风素材](https://github.com/Hazer-BJTU/yada/tree/bfc48dcd2d26e8853f805fc053b7e45c82b97727/artwork/deepseek-whale)中的 `base.png` 作为图一、`poses.png` 作为图二。站姿使用本次生成的同画风 `hair.webp` 对应的原始出图作为图一、初版 `base.png` 作为图二。

## 改绘提示词

每次将下方对应的画风和动作分别填入 `{style}`、`{pose}`。

```text
Use case: identity-preserve. Redraw one high-resolution standalone full-body transparent 2D character sprite for a desktop assistant.
Image 1 is the exact edit target and identity master. Match its illustration style, face, proportions, palette, camera, lighting, skirt shape, legs, feet, hair volume, accessories, tail position, and framing as closely as possible. Image 2 is a gesture reference only. Take just the requested gesture. Do NOT draw a character sheet. Re-illustrate details cleanly at full resolution using the quality of Image 1.
Edit only the facial expression, arm and hand pose as follows: {pose}
Keep a single centered front-facing blue-haired whale maid with long flowing dark navy hair sweeping to viewer LEFT in ocean-blue curls, a single curled ahoge, two dark whale fin ears with white undersides, white ruffled maid headband, small bright blue bow tied above the fin at viewer RIGHT. A single dark blue whale tail curves up behind her at viewer RIGHT with two white-edged flukes. Identical high neck navy long-sleeved maid dress, ruffled cream-white pleated bib and apron edged with a narrow undulating cyan line, blue ribbon and circular gold brooch, four gold waist buttons, white stockings, dark navy Mary Jane shoes, ankles gently crossed as in the reference. {style}
One intact full figure only, from tip of hair to soles, centered feet, fills 94–97% of the frame height, generous side clearance, no cut-off hair, fins, tail or shoes. True transparent RGBA alpha background, all space around and between shapes fully transparent. Clean antialiased silhouette, opaque whites, no glow, no haze, no backdrop, no drop shadow, no ground, no sticker outline, no props, no lettering, no logos, no UI.
```

### 画风

- `anime` — Tall elegant adult anime proportions, about 6.5 heads tall as pictured, delicate intricate linework, soft dimensional cool cel shading, gently glossy hair with fine strands, delicate detailed expressive face. Vertical portrait composition, 1024 × 1536. Keep the whole silhouette narrow, no wider than 56% of her height.
- `chibi` — Q-version chibi illustration of the same adult character, exactly the large round head and miniature proportions of Image 1, roughly 2.5 heads tall, very large sparkling blue anime eyes when open, clean bold dark contours with crisp cel-shaded highlights, neat miniature white frills. Portrait composition, 1024 × 1536. Keep the whole silhouette compact and no wider than 65% of her height.

### 动作

- `smile.webp` — S M I L E. A quiet, contented closed-mouth smile, BOTH eyes gently CLOSED in upward arcs, brows relaxed, subtle warm blush. Both arms go behind her back, both hands completely hidden behind the waist. Keep her shoulders relaxed. Match the gesture of the top LEFT small pose.
- `hair.webp` — HAIR ADJUSTMENT. Open blue eyes and a small smile, head tilts slightly toward viewer left. Her hand on viewer RIGHT lifts to touch a strand of hair immediately below her blue hair ribbon with delicate curved fingertips. Other arm hangs loosely beside her skirt with open relaxed hand. Match the gesture of the top CENTER small pose.
- `ponder.webp` — THINKING. Open blue eyes look slightly up to viewer RIGHT in thought. Lips gently pursed. One index finger from viewer LEFT touches just below her lower lip at the chin. Other forearm is horizontal across the waist with its hand supporting that elbow. Match the gesture of the top RIGHT small pose.
- `observe.webp` — OBSERVING. Both arms confidently FOLDED ACROSS THE CHEST, hands resting on opposite upper sleeves, natural visible fingers. Calm, focused small smile, both blue eyes looking slightly DOWN toward viewer LEFT, chin slightly down. Match the gesture of the bottom LEFT small pose.
- `wait.webp` — ASKING. Open blue eyes looking directly at the viewer with a gently inquisitive expression and a small round open mouth. One hand at her upper chest near the gold clasp, the other hand extended slightly forward at viewer LEFT with its palm turned UP as if politely asking. Match the gesture of the bottom CENTER small pose.
- `done.webp` — DONE. Her hand at viewer LEFT gives an unambiguous thumbs up beside her shoulder with four curled fingers. The other arm reaches slightly out and down next to her skirt, relaxed open hand. Broad joyful smile with mouth open, both eyes squeezed closed in happy arcs. Match the gesture of the bottom RIGHT small pose.
- `base.webp` — DEFAULT STANDING POSE. Match the calm pose in Image 2. Both hands are now lowered and clasped gently together over the white apron at the front of her skirt below the waist. One hand rests naturally on top of the other, neatly aligned fingers with a slight overlap. Relaxed elbows. Neither hand is raised near her face. She is looking softly at the viewer with bright open blue eyes, a warm closed-mouth smile, and the same slight head tilt as in Image 1. Preserve the height of the skirt hem and the proportions of the legs from Image 1.

## 动作差分提示词

每个动作以对应画风原始出图为图一，替换 `{gesture}`。思考和闭眼思考、观察和操作终端、阅读和书写、协作和响指共用相近的姿态。生成时沿用相同的头部角度、肩线、裙摆与脚底位置。

```text
Use case: identity-preserve. Image 1 is the exact full-body sprite to edit in place for the next frame of a desktop assistant. Local edit ONLY to the arms, fingers and expression. {gesture}
Preserve the ENTIRE outline and position of her head, hair strands, headband, curled ahoge, both whale fins, ribbon, torso, skirt, apron, tail and its flukes, legs crossed and Mary Jane shoes, down to the individual folds and highlights. Match the reference's exact proportions, style, colors, line quality, framing, scale, rotation and lighting. Full body in the same spot from tip of hair to sole of shoes. No shift of body weight. Keep arms within existing silhouette. Two natural hands only. One character, one vertical 1024 × 1536 image, transparent background with real alpha, sharp edges. No crop, no floor, no cast shadow, no opaque background, no halo, no captions, no UI.
```

- `reflect.webp`（参考 `ponder.webp`） — A quiet deep-thought expression continuing the same thinking pose. Softly CLOSE both eyes. A contemplative mouth. Keeping her elbow supported by the same forearm in the same place, pivot only the raised hand a little so one fingertip now rests against her temple beside the eyebrow on viewer LEFT. Keep the exact head tilt, do not bow her torso.
- `communicate.webp`（参考 `base.webp`） — She is quietly coordinating with a colleague, a tiny open smile and attentive eyes. CUP the hand on viewer RIGHT by the base of her right-side whale ear-fin as if listening. No headset. On viewer LEFT, bend the other elbow close to her waist, raising that hand at shoulder height with a relaxed slightly open palm turned upward, a subtle conversational gesture. Keep a small air gap between this hand and her face, fingers clear against dark hair. No object or symbols.
- `snap.webp`（参考 `communicate.webp`） — One tiny but very legible change from her listening pose. She SNAPS THE FINGERS of the raised hand on viewer LEFT at shoulder height. Show the instant just after release: thumb pointing up and slightly outward, index raised in an elegant relaxed curve, middle finger curled firmly down to the base of the thumb, ring finger and pinky folded. Add two tiny luminous cyan-white comic snap strokes just above this hand to make the snap clear at desktop icon size. No letters. Her open eyes and confident small smile convey a bright idea. Preserve the exact other hand touching her fin, elbow locations, face position and entire body.
- `reading.webp`（参考 `base.webp`） — Reading intently. Her open blue eyes glance down at a small, real open midnight-blue hardcover book held in BOTH hands with cream pages, its spine vertical and covers facing the viewer at her waist. Simple unmarked covers, fine gold edge, no text or glyphs. Elbows close to torso and both hands clearly support the lower sides of the book. Keep her chin, neck and shoulder positions exactly as drawn.
- `writing.webp`（参考 `reading.webp`） — Writing on a small navy hardcover notebook at the same height and scale as this book. Her hand at viewer RIGHT cradles the notebook, tilted back with cream pages facing her, and the hand on viewer LEFT holds a slim visible gold pen in a natural writing grip, tip touching the page. Make the pen and writing gesture legible. Keep the downward gaze and head exactly as drawn. No readable letters.
- `terminal.webp`（参考 `observe.webp`） — Change the folded forearms into using a small actual matte slate-gray electronic tablet in landscape orientation at the same height at her waist. Show the plain dark gray back of the slim rectangular device, one tiny corner camera dot and a subtle silver rim. The hand on viewer RIGHT supports the bottom edge, the index finger of the hand on viewer LEFT taps the screen facing her behind the top edge. A slight blue reflection on the fingertips. Keep both elbows and the downward focused gaze at EXACTLY their current positions. No hologram, no floating screen or keyboard, no text.
