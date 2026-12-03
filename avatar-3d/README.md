# MTalk 3D Avatar

A fully rigged 3D character that runs in the browser: it walks, runs, jumps, gestures and moves its lips when it speaks. The model is built in code (no external 3D file needed) and can be exported as a GLB.

![Avatar](preview.jpg)

## Try it without building

Open `standalone/mtalk-avatar.html` in Chrome or Safari. It is the whole app in one file.

## Run from source

```bash
cd avatar-3d
npm install
npm run dev      # then open the address it prints
npm run build    # static site in dist/
```

## Controls

| Action | Phone | Keyboard |
| --- | --- | --- |
| Walk | Joystick, or tap the ground | WASD / arrows |
| Run | "Run" button, or push the joystick all the way | Shift |
| Jump | "Jump" | Space |
| Gestures | Wave, Namaste, Dance, Clap, Yes, No | 1–6 |
| Mood | Neutral, Happy, Surprised, Angry, Sad | — |
| Speak | Type text and press "Speak" | Enter |
| Lips from microphone | 🎤 | — |
| Camera | Drag to rotate, pinch to zoom | Mouse |

The voice comes from the browser's own speech synthesis, in English or Hindi depending on the text. On a device with no matching voice the avatar moves its lips silently and shows the text in a bubble.

## Driving it from your own code

The page exposes `window.mtalkAvatar`:

```js
mtalkAvatar.say('Hello!');         // speak (returns a Promise)
mtalkAvatar.play('wave');          // wave | namaste | dance | clap | nod | shake | jump
mtalkAvatar.mood('happy');         // neutral | happy | surprised | angry | sad
mtalkAvatar.walkTo(1.5, -2);       // walk to ground position x, z
await mtalkAvatar.exportGLB();     // ArrayBuffer
```

To connect an AI or chat, pass its reply to `say()`.

## GLB model

`models/mtalk-avatar.glb` (or the page's "Download GLB" button) contains:

- The full model in a T-pose with named joints: `Hips, Torso, Head, Shoulder/Elbow/Wrist/Fingers L·R, Hip/Knee/Ankle L·R`
- 4 mouth morph targets: `open, wide, round, smile`
- 11 animation clips: `Idle, Walk, Run, Jump, Wave, Namaste, Clap, Nod, Shake, Dance, Talk`

It opens in Blender, Unity, Unreal or any glTF viewer. The body is made of separate rigid parts (not a skinned mesh), so ball joints are visible; the toy-like look is deliberate.

## Where the code is

- `src/avatar/build.js` — model geometry, colours and joints
- `src/avatar/animations.js` — all poses and clips
- `src/avatar/avatar.js` — locomotion, blending, face, baking for GLB
- `src/speech.js` — speech and lip sync
- `src/main.js` — scene, camera, input and buttons
