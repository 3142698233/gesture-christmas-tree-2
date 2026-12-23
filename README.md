# 🎄 星光圣诞 · 手势控制星尘圣诞树

一棵由星尘点亮的粉色圣诞树：WebGL 点精灵渲染的螺旋星尘树、树顶星芒、飘雪、烟花与逐字浮现的星尘祝福，叠加 MediaPipe Hands 摄像头手势控制（右下角实时显示识别画面）。

## ✨ 效果

- **星尘圣诞树**：35000+ WebGL 粒子组成锥形星尘树 + 香槟金螺旋丝带 + 树底柔光 + 背景雪星
- **树顶星芒**：十字星芒与光晕
- **飘雪**：柔焦雪花缓慢飘落
- **烟花**：点击星空绽放烟花，默认每 5–9 秒自动升空
- **星尘祝福信**：收信人 / 祝福语 / 落款 / 日期逐字浮现，可用右上角「定制祝福」修改并保存在浏览器本地
- **星光颜色**：玫瑰粉 / 香槟金 / 冰川蓝
- **背景音乐**：本地 `assets/christmas.m4a` 循环播放，右上角音乐按钮开关（浏览器要求先点击才能出声）
- **其他按钮**：全屏欣赏、重播星光动画

## 🤲 手势控制（右下角预览）

| 手势 | 效果 |
| --- | --- |
| ✊ 握拳 | 星尘聚拢成树；左右移动拳头可带动树旋转 |
| 🖐 张开手掌 | 星尘散开 |
| ☝️ 1 根手指 | 切换星光颜色（粉 → 金 → 蓝） |
| ✌️ 2 根手指 | 开 / 关飘雪 |
| 🤟 3 根手指 | 在对应位置绽放烟花 |
| 无手 | 保持当前形态 |

也可以不用摄像头：鼠标拖动旋转、点击星空放烟花；地址栏加 `?nocam` 可跳过摄像头只欣赏画面。

## 🚀 运行

```bash
npm install
npm run dev      # 开发
npm run build    # 构建到 dist/
```

线上版本（GitHub Pages）：https://3142698233.github.io/gesture-christmas-tree-2/

## 🛠️ 技术栈与结构

- 渲染：原生 WebGL 点精灵着色器 + 2D Canvas 叠层（`components/stardust/engine.ts`，零外部依赖）
- 手势：MediaPipe Hands（模型与脚本本地化在 `public/mediapipe/hands/`，可离线运行）
- 界面：React + TypeScript + Vite，样式在 `stardust.css`
- 资源：`assets/GreatVibes.ttf`（英文标题字体，许可见 `assets/GreatVibes-LICENSE.txt`）、`public/assets/christmas.m4a`（背景音乐）

```
components/
├── GestureTree.tsx        # 摄像头手势识别、界面、音乐与引擎调度
└── stardust/engine.ts     # 星光圣诞渲染引擎（粒子树/星芒/飘雪/烟花/祝福文字）
```

## 📝 说明

- 手势识别需要摄像头权限（`https://` 或 `localhost` 环境下可用）。
- 若识别效果不佳，请确保手掌正对镜头、光线充足，并查看右下角角标里的「手势: …」确认识别结果。