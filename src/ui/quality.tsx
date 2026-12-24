import type { UIModel } from "./types";
export function QualityChoice({model:m,id="graphics-quality"}:{model:UIModel,id?:string}) {
  return <fieldset className="quality-choice">
    <legend>3D 画质</legend>
    <label htmlFor={id}>画面效果</label>
    <select id={id} data-graphics-quality="" key={m.graphicsQuality} defaultValue={m.graphicsQuality}>
      <option value="cinematic">电影级（默认）</option>
      <option value="standard">标准</option>
      <option value="smooth">流畅省电</option>
    </select>
    <p>电影级呈现细腻光影，标准兼顾清晰与流畅，流畅省电关闭实时阴影。持续卡顿时会临时降低画质，可随时调回。</p>
  </fieldset>;
}
