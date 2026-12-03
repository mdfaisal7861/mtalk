# MTalk 3D अवतार

ब्राउज़र में चलने वाला, पूरी तरह rigged 3D कैरेक्टर: चलता है, दौड़ता है, कूदता है, हाव-भाव करता है और बोलते समय होंठ हिलाता है। मॉडल कोड से बनता है (कोई बाहरी 3D फ़ाइल नहीं चाहिए) और GLB के रूप में एक्सपोर्ट हो सकता है।

![अवतार](preview.jpg)

## चलाना

```bash
cd avatar-3d
npm install
npm run dev      # फिर दिखाया गया पता ब्राउज़र में खोलें
npm run build    # dist/ में स्थिर साइट
```

## कंट्रोल

| काम | मोबाइल | कीबोर्ड |
| --- | --- | --- |
| चलना | जॉयस्टिक, या ज़मीन पर टैप | WASD / तीर |
| दौड़ना | "दौड़" बटन, या जॉयस्टिक पूरा धकेलें | Shift |
| कूदना | "कूदो" | Space |
| हाव-भाव | हाथ हिलाओ, नमस्ते, नाचो, ताली, हाँ, ना | 1–6 |
| भाव | सामान्य, खुश, हैरान, गुस्सा, उदास | — |
| बोलना | टेक्स्ट लिखकर "बोलो" | Enter |
| माइक से होंठ | 🎤 | — |
| कैमरा | खींचकर घुमाएँ, पिंच से ज़ूम | माउस |

आवाज़ ब्राउज़र की अपनी speech synthesis से आती है। जिस डिवाइस पर हिंदी/अंग्रेज़ी आवाज़ नहीं है वहाँ अवतार चुपचाप होंठ हिलाता है और बोला गया टेक्स्ट बबल में दिखता है।

## अपने कोड से चलाना

पेज `window.mtalkAvatar` देता है:

```js
mtalkAvatar.say('नमस्ते!');        // बोलो (Promise लौटाता है)
mtalkAvatar.play('wave');          // wave | namaste | dance | clap | nod | shake | jump
mtalkAvatar.mood('happy');         // neutral | happy | surprised | angry | sad
mtalkAvatar.walkTo(1.5, -2);       // ज़मीन के x, z तक चलकर जाओ
await mtalkAvatar.exportGLB();     // ArrayBuffer
```

किसी AI या चैट से जोड़ना हो तो उसका जवाब `say()` में भेज दें।

## GLB मॉडल

`models/mtalk-avatar.glb` (या पेज का "GLB डाउनलोड" बटन) में है:

- T-pose में पूरा मॉडल, नाम वाले जोड़: `Hips, Torso, Head, Shoulder/Elbow/Wrist/Fingers L·R, Hip/Knee/Ankle L·R`
- मुँह के 4 morph target: `open, wide, round, smile`
- 11 एनिमेशन क्लिप: `Idle, Walk, Run, Jump, Wave, Namaste, Clap, Nod, Shake, Dance, Talk`

इसे Blender, Unity, Unreal या किसी भी glTF व्यूअर में खोला जा सकता है। शरीर अलग-अलग कठोर हिस्सों से बना है (skinned mesh नहीं), इसलिए जोड़ों पर गोले दिखते हैं — खिलौने जैसा रूप जान-बूझकर है।

## कोड कहाँ है

- `src/avatar/build.js` — मॉडल की ज्योमेट्री, रंग और जोड़
- `src/avatar/animations.js` — सारे पोज़ और क्लिप
- `src/avatar/avatar.js` — चलना, मिलाना (blending), चेहरा, GLB के लिए बेकिंग
- `src/speech.js` — बोलना और होंठ मिलाना
- `src/main.js` — सीन, कैमरा, इनपुट और बटन
