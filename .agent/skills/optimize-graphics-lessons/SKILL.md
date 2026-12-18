---
name: optimize-graphics-lessons
description: Kinh nghiệm thực chiến đo & tối ưu hiệu năng Three.js giữ nguyên chất lượng đồ họa, làm sóng thần GLSL chân thật kèm hạt nước, và kiểm thử tự động (advanceSimulationSeconds + chụp canvas) cho dự án gameweb2.
---

# Kinh nghiệm tối ưu hiệu năng & đồ họa (gameweb2)

Dùng skill này khi được giao: tối ưu FPS mà **không được giảm chất lượng đồ họa**, làm lại sóng thần/nước cho chân thật, thêm hiệu ứng va đập bờ, hoặc sửa UI/mốc phá hủy công trình trong gameweb2.

## 0. Nguyên tắc vàng

1. **Đo trước — sửa sau — đo lại**, luôn kèm ảnh chụp trước/sau để chứng minh không mất chất lượng.
2. **Không bao giờ giảm chất lượng đồ họa** khi được yêu cầu "tối ưu giữ đồ họa": chỉ cắt hình học vô hình (tam giác dư, mesh gộp), giảm số lần lấy mẫu texture trùng lặp, giảm draw call — không hạ độ phân giải texture/shadow map, không tắt cast shadow đang thấy được, không xoá chi tiết nhìn thấy.
3. **Mỗi thay đổi phải reset sạch** bằng `Xem lại` (`returnToIdleShowcase`): trạng thái sau reset phải **giống hệt** snapshot ban đầu.
4. Trả lời ngắn gọn bằng tiếng Việt: file đã sửa, số đo thực tế, phần chưa kiểm chứng. Không push/deploy khi chưa được yêu cầu.
5. Dùng `npm.cmd run build`; không dùng `&&`/`||` trong PowerShell 5.1; không sửa/xoá `public/models/` khi Vite dev đang chạy (EBUSY).

## 1. Cách đo hiệu năng chuẩn trong môi trường browser-use (tab ẩn)

- `requestAnimationFrame` bị throttle khi tab ẩn → **không đo FPS bằng rAF**.
- Đo đồng bộ bằng `postFx.render()` + `gl.readPixels(0,0,1,1,gl.RGBA,gl.UNSIGNED_BYTE,px)` để ép GPU hoàn tất; lặp 6–9 lần, bỏ 2 lần warmup, lấy trung vị.
- Muốn chỉnh cỡ đo: `r.setPixelRatio(1); r.setSize(1920,1080); app.postFx.resize(1920,1080,1); camera.aspect=16/9; camera.updateProjectionMatrix()`.
- Đo có mô phỏng: `t0=performance.now(); app.advanceSimulationSeconds(1/30, 1/30); gl.readPixels(...); dt=performance.now()-t0`.
- Đếm draw call/tam giác: `r.info.autoReset = false; r.info.reset();` rồi chạy N khung, **chia N** (vì info cộng dồn qua mọi pass, kể cả post-processing và shadow pass).
- Tách chi phí: so `r.render(scene, camera)` trực tiếp với `postFx.render()`, và bật/tắt bloom (`postFx.setBloomEnabled(false)`) để biết scene hay post nặng hơn.
- Ghi lại tên GPU qua `WEBGL_debug_renderer_info` (ví dụ GT 730 rất yếu) để báo cáo trung thực.

Kết quả tham chiếu đã đạt ở gameweb2 (1920×1080, GT 730): idle 91 → ~59 ms/khung, cao điểm sóng thần 172 → ~109 ms/khung; tam giác/khung 8,34M → ~2,34M; draw call idle ~420.

## 2. Tối ưu hiệu năng giữ nguyên đồ họa (đã kiểm chứng)

### 2.1 Giảm tam giác SkinnedMesh bằng meshoptimizer (lớn nhất)
- `MeshoptSimplifier.simplifyWithAttributes(indices, positions, 3, attrs, 5, [0.6,0.6,0.25,0.25,0.25], null, targetIndexCount, 0.03, ['LockBorder'])` với attrs = uv + normal (5 float/vertex).
- Geometry không index phải `mergeVertices(geo, 1e-4)` trước; compact lại vertex được tham chiếu bằng `Int32Array(vertCount).fill(-1)` remap cho **mọi** attribute (position/normal/uv/skinIndex/skinWeight).
- Chỉ simplify prefab gốc 1 lần trước khi clone 29 nhân vật. Kết quả: nữ 124.218 → 14.986 tris, nam 42.470 → 11.424 tris, ngoại hình không đổi.

### 2.2 Hình học thực vật
- Giảm segment của tán dừa (PlaneGeometry leaf 1×3 → 1×2), thân/rib dùng `openEnded = true`; 126 cây dừa giảm ~44% tam giác tán.

### 2.3 Shader mặt đất
- Trong `onBeforeCompile`, chỉ sample texture biome khi trọng số > 0.004 (`if (wSand > 0.004) ...`) cho cả map/roughness/normal: 16 → 4–6 lần lấy mẫu/px, không đổi hình ảnh.
- Luôn `safeNormalize` cho normal map tổng hợp (length > 1e-5).

### 2.4 Gộp mesh tĩnh theo material + "dynamic unit"
- Mỗi cụm động (nhà sập, dù, cụm bị phá, rotor cối xay, tháp đèn) là 1 `unit` riêng; bên trong unit gộp mọi mesh tĩnh cùng `material|castShadow|receiveShadow|wall|attrSig` thành 1 mesh bằng `mergeGeometries` (bỏ attribute `tangent`, `applyMatrix4(invUnit * mesh.matrixWorld)`), xoá mesh gốc.
- Tập `dynamicRoots` (Set) để hàm gộp **bỏ qua** con động lồng bên trong (ví dụ cap cối xay, từng cánh quạt, rotor). Nếu quên, rotor sẽ bị gộp chung thành 1 khối và không thể rơi từng cánh!
- Kết quả: mesh làng 341 → 178, draw call 498 → 392, ảnh chụp giống hệt.

### 2.5 Thứ tự ưu tiên khi còn chậm
- Đo probe từng nhóm mesh (tris × castShadow), xác định phần chiếm ms: trên GT 730 idle ~51 ms là scene, ~7,5 ms là bloom.
- Chỉ tối ưu tiếp những gì **không đổi hình ảnh**; nếu phải đổi (tắt shadow, giảm texture) thì báo rõ trade-off và hỏi người dùng.

## 3. Làm sóng thần chân thật (GLSL + JS + hạt nước)

### 3.1 Mô hình sóng
- Hồ sơ tham số theo `u = s - (front + warp(v,t))`, `p = clamp(-u/TSU_WF,0,1)`:
  - `rise = pow(smoothstep(0,1,p), 1.45)` dốc hơn, có `concaveScoop` âm và `lipThrow` dương (gaussian quanh `faceP≈0.76`) → vòm cuộn lồi thật.
  - Mép môi biến thiên theo `tsuLipVar(v,t)`; thêm răng cưa `serr` + gân `rib` ở vertex để silhouette không phẳng.
- **Bắt buộc đồng bộ JS ↔ GLSL**: `tsunami.js` (`evalAt`, `crestPoint`, `applyUniforms`) phải dùng đúng hằng số/công thức, và shader phải dùng `uTsuTime` (không phải `uTime` chung) thì hạt nước/camera mới bám đúng đỉnh sóng.

### 3.2 Ba lỗi "nhựa / thác nước" kinh điển và cách chữa
1. **Mặt sóng xám bạc như nhựa**: do phản xạ Fresnel bầu trời xám trên mặt đứng. Chữa: `wallAtten = clamp(vTsuWallMask*uTsuActive + inBore*0.6,0,1); fresnel *= mix(1.0, 0.13, wallAtten)` và giảm specular thân sóng, dồn highlight vào glint hẹp + sheen mềm.
2. **Vân "cánh hoa" lặp đều**: do nhiễu sin giao thoa (`sin(a)+sin(b)+sin(c)`) trong veins/ripple. Chữa: thay bằng value-noise domain-warped (`noise2D`/`fbm2` hoặc `ridged2`), không dùng tổng sin tần số cố định cho màu/normal.
3. **Mặt sóng trắng xoá như thác khi tràn vào đất liền**: `floodLand = smoothstep(-1.2,0.6,terrainY) * ...` bật cả trên mặt sóng. Chữa: nhân `(1.0 - inFace)` để flood chỉ áp cho vùng nước tràn phía sau, không áp lên mặt sóng.

### 3.3 Màu & chi tiết
- Thân: belly `vec3(0.003,0.011,0.018)` → body `vec3(0.004,0.036,0.055)` → crest `vec3(0.014,0.125,0.148)`; SSS ngọc lục bảo `vec3(0.025,0.36,0.32)` chỉ ở phần trên mỏng (`thinGlow`), cộng "hollow" tối dưới môi cuộn (`exp(-((faceP-0.70)/0.16)^2)`).
- Bọt: nhiều lớp `max(...)` — lipFoam, crestCap, chunkFoam (ridged + clump3D), dripFoam thưa + `sectionBreak` (noise tần số thấp) để đoạn mặt kính/đoạn bọt, patchFoam, toeFoam mép rách, boreFoam, landChurn; clamp tổng ≤ 0.94.
- Muốn thêm bóng chỉ nên tăng nhẹ: specCore 0.92→1.08, specSheen 0.12→0.16, faceGlint 0.55→0.78 + faceSheen pow(NdotH,20)*0.13. Tăng quá tay sẽ quay lại vẻ nhựa.

### 3.4 Hạt nước (effects.js)
- Atlas bọt 512px = 4 ô 256px: cụm bọt sôi, sương mềm, màn nước xéo, giọt nhỏ; `pow(alpha, 1.12)*1.25` + top-light shading theo `fract(uv.y*2)`.
- Phát theo **dt debt** (`toeDebt/crestDebt/mistDebt += dt*rate; while(>=1) emit`), không theo xác suất mỗi khung → mật độ độc lập FPS.
- Va bờ: `emitToeFoam` kiểm tra độ sâu đáy (`groundY > -3.2`), bắn thêm cột nước/giọt/mist; `spawnImpactBurst` 3 loại hạt (cột nước, bọt cụm, sương).
- Lưu ý: từng thử mật độ dày đã tạo "tường sương trắng" che sóng — giữ alpha thấp (mist 0.13–0.28) và kích thước nhỏ.

## 4. Kinh nghiệm gameplay/UI đã làm

- **Chữ thông báo**: xoá hẳn phần tử DOM + CSS + callback + hàm `updateBanners`; grep lại toàn repo từ khoá tiếng Việt để chắc chắn không sót.
- **Gom nút vào bánh răng**: giữ nguyên `id` nút cũ (`btn-audio`, `btn-quality`) để không phá logic; bọc trong `#settings-wrap` (relative) + panel absolute; đóng panel khi `pointerdown` ngoài wrap và trong `handleModeChange` (hàm `closeSettings` khai báo function declaration để hoisting dùng được trước).
- **Cột đèn đỏ-trắng & cối xay gió phá hủy**:
  - Tách phần tĩnh cần đứng yên (chân đá cối xay) khỏi nhóm động (thân + nắp + rotor); thêm nhóm động vào `mergeUnits` **và** `dynamicRoots`.
  - Kích hoạt theo `tsunami.evalAt(x,z)` (`e.u < ngưỡng`, `e.h > baseY + ...`), không dựa vào thời gian cứng.
  - Cánh quạt: `rootGroup.attach(armPivot)` giữ nguyên world transform rồi mô phỏng rơi (trọng lực −14.5, nảy 0.24, ma sát, ngủ khi chậm) với `comOffset` (0,2,0) và `radius` để không lún đất.
  - Tháp: quay quanh trục `up × dir` (tức `(dz,0,-dx)`) để ngả đúng hướng sóng; reset phải `removeFromParent()` + gắn lại vào cha gốc + khôi phục `position/quaternion/rotation`.
  - Thêm `getStats()` đếm `towersFallen`, `windmillsDamaged`, `windmillDebris` để kiểm thử tự động.

## 5. Quy trình kiểm thử bắt buộc (browser-use)

1. Reload trang → poll `window.__ISLAND_APP__?.ready`.
2. Chụp ảnh không cần screenshot: `app.advanceSimulationSeconds(t, 1/30); return app.sceneCtx.renderer.domElement.toDataURL('image/jpeg', 0.85)` lưu qua `filePath` JSON rồi decode base64 bằng node (tránh chuỗi quá lớn trong hội thoại).
3. Lặp cho các mốc: 6.5s, 11.6s, 12.6s, 13.2s, 14.4s, 16.2s, 19.5–20.8s, 26s (mỗi lần `returnToIdleShowcase()` → `startSequence()` → advance để tái lập).
4. Snapshot trạng thái `init / end(30s) / reset` gồm: `mode`, `students.getStats()`, `hairCounts` (20/6/3), `islandSystem.getSweepStats()`, `village.getStats()`, `structures.getStats()`, `tsunami.state`. `reset` phải bằng `init`.
5. `mcp__browser-use__list_console_messages({})` — chỉ chấp nhận cảnh báo FBXLoader có sẵn; 0 lỗi.
6. `npm.cmd run build` thành công rồi mới deploy.

## 6. Deploy GitHub Pages

- Commit lên `main` → workflow `.github/workflows/deploy.yml` tự build & deploy Pages.
- Đồng thời cập nhật nhánh `gh-pages` (chứa index.html + assets + models/hdri/textures + `.nojekyll`):
  - `git worktree add <tmp> gh-pages`; xoá `assets/*` cũ, chép `dist/index.html` + `dist/assets/*`, tạo `.nojekyll`; commit + `git push origin gh-pages`; `git worktree remove <tmp>`.
- Không đẩy `GEMINI.md` hay file tạm không liên quan nếu không được yêu cầu.
