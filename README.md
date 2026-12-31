# FrameStudio

在浏览器里给 3D 模型的指定表面添加纹理。第一个纹理是碳纤维，测试模型是 PSA 卡砖的框体。

```
npm install
npm run dev      # http://localhost:5173
npm test
npm run build
```

在线版本：https://qop3.github.io/frame_studio/ （推送到 `main` 后由 GitHub Actions 自动测试并发布）

## 预览与输出

| | 碳纤维效果（点按钮渲染） | 实体外形（默认视图） |
|---|---|---|
| 做法 | PBR 贴图，不改几何 | 沿花纹切分网格并移动顶点 |
| 更新 | 点「渲染碳纤维效果」 | 改参数后自动更新 |
| 导出 | 无，只在网页里看 | 二进制 STL，毫米 |

两者都来自 `src/core/weave.ts` 的同一个函数 `sampleWeave`，所以预览的花纹就是导出的花纹。

## 技术栈

| 部分 | 选择 | 理由 |
|---|---|---|
| 渲染 | three.js（WebGLRenderer） | `MeshPhysicalMaterial` 自带清漆和各向异性高光，碳纤维不需要自写 shader |
| 界面 | React + react-three-fiber + drei | 状态驱动场景，拾取和相机控制现成 |
| 状态 | zustand | 体积小，适合编辑器类应用 |
| 几何计算 | 自写 TypeScript 核心 + three-mesh-bvh | 核心只处理纯数据，可在 Worker 或 Node 里跑 |
| 后台 | Web Worker + Comlink | 模型不上传，界面不卡，无服务器成本 |
| 工具 | Vite、TypeScript、Vitest | |

暂不采用：

- **WebGPURenderer / TSL**：react-three-fiber 的稳定版（v9）仍以 WebGL 为主，当前效果也不需要它。
- **Babylon.js**：能力足够，但 React 集成和网格处理生态不如 three.js 合适。
- **Python / Blender 服务端**：现在的计算量浏览器几秒就能完成。

## 架构

```
src/
  core/      纯几何与纹理算法，不依赖 React 和 DOM
    import.ts    OBJ / STL -> 焊接后的网格，统一为毫米
    segment.ts   按折角和朝向切分表面区域，识别外侧墙
    rim.ts       识别环形顶面，给出沿边和向内的坐标
    unwrap.ts    把选中的面按毫米展平，墙面沿周长展开
    weave.ts     碳纤维花纹定义，以及由它生成的 PBR 贴图
    slice.ts     沿等值线切分网格，保持封闭
    relief.ts    沿花纹切分 + 位移，生成实体浮雕
    thickness.ts 测量选区背后的最薄壁厚
    raycast.ts   射线查询（BVH）
    export.ts    写 STL
  worker/    在后台线程运行 core；client.ts 是唯一入口
  viewer/    three.js 场景、材质
  ui/        控制面板
  store.ts   应用状态
```

数据流：`文件 -> Worker 解析并切分 -> 选区与参数 -> Worker 浮雕 -> 外形预览 -> 导出 STL`

碳纤维效果是单独的视图，不参与导出；改动花纹参数会自动回到外形视图。

要改成服务端计算时，让 `worker/client.ts` 返回同样接口的 HTTP 客户端即可，`core` 可直接在 Node 运行。

## 关键做法

- **选侧面**：以折角和朝向为界做区域生长，再从面中心向外发射射线；不再碰到自身的墙才是外侧。
- **避开卡扣**：墙上 12° 以上的内凹或通向凹面的折角也作分界，凸出外墙的卡舌沿墙面线切开，所以卡扣默认不加纹路，仍可手动点选。
- **不拉伸、无接缝**：墙面的 u 是沿周长走过的毫米数。闭合一圈后微调比例和角度（远小于 1%），使任意角度的花纹首尾相接。
- **顶面沿边走**：窄环形的顶面按外轮廓展开，u 沿边、v 向内，并和侧面的花纹对齐；可以单独平移。
- **沟线不锯齿**：网格按花纹自身的格线切开，每条沟都落在三角形的边上；边缘过渡带也沿边界平行切开。
- **保持封闭**：相邻面共用同一个切分点；选区边界上的顶点不动。

## 已知限制

- 上方向固定为 Z。墙面和环形顶面以外的区域用平面投影，圆弧倒角上花纹会有拼接痕迹。
- OBJ / STL 不记录单位：整体尺寸小于 1 时按米处理，否则按毫米。
- 壁厚按表面法线方向采样测量，向内刻时最多刻到剩 0.8 mm，原本更薄处不刻；不检查自相交。

## 后续

1. 更多纹理：把 `sampleWeave` 抽成纹理注册表（拉丝、蜂窝、上传高度图）。
2. 3MF 导出，以及导出前按误差简化网格。
3. 保存和载入项目参数。
