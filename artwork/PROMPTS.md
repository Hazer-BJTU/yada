# 鲸鱼娘立绘

两种画风各有七张独立的透明 WebP。每张图由 ChatGPT 内置图像工具单独改绘，使用透明背景。原设、二次设计、图像参考及许可见[来源与修改记录](deepseek-whale/CREDITS.txt)。

| 画风 | 目录 | 画布 | 上下留白 |
| --- | --- | --- | --- |
| 动漫立绘 | [anime](deepseek-whale/anime) | 960 × 1500 | 各约 15 px |
| Q 版 | [chibi](deepseek-whale/chibi) | 920 × 1250 | 各约 13 px |

同一画风的图片保持相同尺寸。按可见轮廓等比缩放，脚底中心对准画布中线，清除透明区残留的微弱噪点后以无损 WebP 编码。[角色清单](deepseek-whale/character.json)直接引用整张图。替换同名动作时无需调整裁剪坐标。

| 站姿 | 微笑 | 整理头发 | 思考 | 观察 | 询问 | 完成 |
| --- | --- | --- | --- | --- | --- | --- |
| ![动漫站姿](deepseek-whale/anime/base.webp) | ![动漫微笑](deepseek-whale/anime/smile.webp) | ![动漫整理头发](deepseek-whale/anime/hair.webp) | ![动漫思考](deepseek-whale/anime/ponder.webp) | ![动漫观察](deepseek-whale/anime/observe.webp) | ![动漫询问](deepseek-whale/anime/wait.webp) | ![动漫完成](deepseek-whale/anime/done.webp) |
| ![Q 版站姿](deepseek-whale/chibi/base.webp) | ![Q 版微笑](deepseek-whale/chibi/smile.webp) | ![Q 版整理头发](deepseek-whale/chibi/hair.webp) | ![Q 版思考](deepseek-whale/chibi/ponder.webp) | ![Q 版观察](deepseek-whale/chibi/observe.webp) | ![Q 版询问](deepseek-whale/chibi/wait.webp) | ![Q 版完成](deepseek-whale/chibi/done.webp) |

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
