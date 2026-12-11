const paths={
  alert:'M12 3.5 21 19.5H3Z M12 9.5v4.5 M12 17h.01',
  play:'m8 4.5 11.5 7.5L8 19.5Z',
  chat:'M7.5 18.2 3 21l1.4-4.8A8 8 0 1 1 7.5 18.2Z M8.5 10.5h.01 M12 10.5h.01 M15.5 10.5h.01',
  edit:'m4 20 1-5L16.5 3.5a2.1 2.1 0 0 1 3 3L8 18l-4 2Z M14.5 5.5l3 3',
  log:'M5.5 3.5h13a1.5 1.5 0 0 1 1.5 1.5v14a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 19V5a1.5 1.5 0 0 1 1.5-1.5Z M8 8h8 M8 12h8 M8 16h5',
  settings:'M9.2 3.2h5.6l.9 3.6 3.5 1.2 1.8 4.9-3.1 2.2-.2 3.7-5.7 1.8-5.7-1.8-.2-3.7-3.1-2.2 1.8-4.9 3.5-1.2Z M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z',
  // Cartographic hex island with twin coastal peaks and sea swells
  island:'M12 2.5 20.5 7.3v9.4L12 21.5l-8.5-4.8V7.3Z M6.8 15.2l3.8-6.4 2.8 4.5 1.8-2.6 2 4.5 M7.5 17.8q2.2 1.1 4.5 0t4.5 0',
  wood:'M12 2 6 10h3l-5 7h6v5h4v-5h6l-5-7h3Z',
  brick:'M3 8h18v12H3Z M3 14h18 M12 8v6 M7 14v6 M17 14v6',
  sheep:'M7 9a4 4 0 0 1 7-3 4 4 0 0 1 5 5 4 4 0 0 1-1 7H7a4 4 0 0 1 0-9Z M7 18v3 M16 18v3 M3 11l4 1',
  wheat:'M12 22V3 M12 8C5 8 5 3 5 3c7 0 7 5 7 5Z M12 13C5 13 5 8 5 8 M12 18C5 18 5 13 5 13 M12 8c7 0 7-5 7-5 M12 13c7 0 7-5 7-5 M12 18c7 0 7-5 7-5',
  ore:'m3 17 5-12 7-2 6 11-7 7Z M8 5l6 16 M8 5l13 9 M3 17l18-3',
  // Winding cobblestone ancient road in perspective with stepped stone pavers
  road:'M4.5 20.5c1.2-5 3.6-8.4 5.5-17 M19.5 20.5c-1.2-5-3.6-8.4-5.5-17 M9.2 7.5h5.6 M7.6 12.2h8.8 M6.1 17h11.8 M12 7.5v4.7 M9.8 12.2v4.8 M14.4 12.2v4.8',
  // Steep pitched timber cottage with chimney, overhanging eaves, and arched door
  settlement:'M2.5 11.5 12 3.2l9.5 8.3 M16.5 4.5v3.1 M5 10v10.5h14V10 M9.8 20.5v-5.3a2.2 2.2 0 0 1 4.4 0v5.3 M3 20.5h18',
  // Fortified double-tower brick citadel with battlements, keep spire, and gatehouse
  city:'M2.5 20.5h19 M4 20.5v-9h7v9 M3.5 11.5V9h2v1.2h2V9h2v2.5 M11 20.5V5.5h8.5v15 M11 5.5V3.5h2v1.2h2.2V3.5h2.2v1.2H19.5v.8 M14.2 20.5v-4.2a1.3 1.3 0 0 1 2.6 0v4.2 M14.5 9.5h2 M14.5 12.8h2 M6.8 14.5h1.6',
  // Rolled parchment scroll stamped with a circular wax seal and twin ribbons
  development:'M6 4.5a2 2 0 0 1 2-2h10.5a2 2 0 0 1 0 4H8a2 2 0 0 1-2-2Z M6 4.5v13a2.5 2.5 0 0 0 2.5 2.5h4.2 M18.5 6.5v5.2 M9.2 9.5h6 M9.2 13h4 M17.5 15.8a2.6 2.6 0 1 1-5.2 0 2.6 2.6 0 0 1 5.2 0Z M13.8 18.2 12.8 21.5 M16.1 18.2 17.2 21.5',
  arrow:'M4.5 12h15 M14 6.5 19.5 12 14 17.5',
  back:'M19.5 12h-15 M10 6.5 4.5 12 10 17.5',
  users:'M16 21v-3a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v3 M9 10a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z M17 3a4 4 0 0 1 0 8 M22 21v-3a4 4 0 0 0-3-3',
  link:'m9 15 6-6 M7 17H6a5 5 0 0 1 0-10h4 M14 7h4a5 5 0 0 1 0 10h-4',
  // Beveled tabletop die with crisp recessed pips
  dice:'M5 3.5h14a1.5 1.5 0 0 1 1.5 1.5v14a1.5 1.5 0 0 1-1.5 1.5H5A1.5 1.5 0 0 1 3.5 19V5A1.5 1.5 0 0 1 5 3.5Z M8.2 8.2h.01 M15.8 8.2h.01 M12 12h.01 M8.2 15.8h.01 M15.8 15.8h.01',
  // Maritime merchant balance scales with brass beam and hanging pans
  trade:'M12 3.5v16 M8.5 19.5h7 M4.5 7.5h15 M12 3.5a1.2 1.2 0 1 0 0 .01 M6.2 7.5 3.6 13.2h5.2Z M17.8 7.5l-2.6 5.7h5.2Z M3.6 13.2a2.8 2.8 0 0 0 5.2 0 M15.2 13.2a2.8 2.8 0 0 0 5.2 0',
  book:'M12 5.2C8.2 2.8 4.4 3.4 2.5 4.4v15.4c3.6-1.6 6.8-.9 9.5 1 2.7-1.9 5.9-2.6 9.5-1V4.4c-1.9-1-5.7-1.6-9.5.8Z M12 5.2v15.6 M15.5 7.5v5.5l1.5-1 1.5 1V7.5',
  reset:'M3.5 10.2a8.8 8.8 0 1 1 1.3 7.5 M3.5 3.5v6.7h6.7',
  close:'m6 6 12 12 M6 18 18 6',
  flag:'M5.5 21.5V3.5 M5.5 4c4.5-2.2 8.2 2.4 13.5 0v9.5c-5.3 2.4-9-2.2-13.5 0',
  check:'m5 12.2 4.2 4.3L19 6.5',
  bot:'M5 7h14v13H5Z M12 7V3 M9 12v2 M15 12v2 M9 17h6 M2 11v5 M22 11v5',
  zoom:'M12 5v14 M5 12h14',
  minus:'M5 12h14',
  // Cartographic 4-point nautical compass rose inside bearing ring (overview)
  focus:'M12 2.5a9.5 9.5 0 1 0 0 19 9.5 9.5 0 1 0 0-19Z M12 5.2 13.9 10.1 18.8 12l-4.9 1.9L12 18.8l-1.9-4.9L5.2 12l4.9-1.9Z M12 12h.01',
  // Nautical directional compass needle with cardinal ticks (camera follow)
  menu:'M4.5 7h15 M4.5 12h15 M4.5 17h15',
  follow:'M12 3a9 9 0 1 0 0 18 9 9 0 1 0 0-18Z M15.8 8.2l-2.3 5.3-5.3 2.3 2.3-5.3Z M12 3v2 M12 19v2 M3 12h2 M19 12h2',
  pause:'M8 5v14 M16 5v14',
  cards:'m3.5 7.2 11.2-3.6 5.8 14.2-11.2 3.6Z M6 4.5 14.5 2',
  // Ceremonial victory chalice flanked by laurel handles
  trophy:'M7.5 3.5h9v6.2a4.5 4.5 0 0 1-9 0Z M7.5 5.2H4.2a2.6 2.6 0 0 0 2.6 4.8h.7 M16.5 5.2h3.3a2.6 2.6 0 0 1-2.6 4.8h-.7 M12 14.2v5.3 M8.2 19.5h7.6 M6.5 21.5h11',
  harbor:'M12 3.2v17.3 M9.5 5.6a2.5 2.5 0 1 0 5 0 2.5 2.5 0 1 0-5 0 M3.5 13.5c0 4.5 3.8 7.5 8.5 7.5s8.5-3 8.5-7.5 M3.5 13.5 2.6 17 M3.5 13.5l3.5 1 M20.5 13.5l.9 3.5 M20.5 13.5l-3.5 1',
  anchor:'M12 3.2v17.3 M9.5 5.6a2.5 2.5 0 1 0 5 0 2.5 2.5 0 1 0-5 0 M3.5 13.5c0 4.5 3.8 7.5 8.5 7.5s8.5-3 8.5-7.5 M3.5 13.5 2.6 17 M3.5 13.5l3.5 1 M20.5 13.5l.9 3.5 M20.5 13.5l-3.5 1',
  knight:'M6 21V10l5-7h5l-1 4 4 4-4 3-3-2-2 4h7v5Z M13 7h.01',
  offline:'M4 4l16 16 M9 5a9 9 0 0 1 11 6 M4 10a9 9 0 0 0 5 9 M14 16l3 3 M12 12h.01',
  send:'m3 3 18 9-18 9 4-9Z M7 12h14',
  copy:'M9 9h10v12H9Z M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1',
  volume:'M11 5 6 9H3v6h3l5 4Z M15.5 8.5a5 5 0 0 1 0 7 M18.5 6a8.5 8.5 0 0 1 0 12',
  volumeOff:'M11 5 6 9H3v6h3l5 4Z M16 9l5 6 M21 9l-5 6',
  enter:'M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4 M10 17l5-5-5-5 M15 12H3',
  exit:'M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4 M16 17l5-5-5-5 M21 12H9',
  chevronDown:'m6 9 6 6 6-6',
  shield:'m12 2.5 8 3.8v5.8c0 4.9-4.8 8.7-8 9.9-3.2-1.2-8-5-8-9.9V6.3Z M12 7.5v5.5 M12 16.8h.01',
};
export const icon=(name,cls='')=>`<svg class="icon${cls?` ${cls}`:''}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${paths[name]||paths.island}"/></svg>`;

const pipPositions={1:[[12,12]],2:[[7,7],[17,17]],3:[[7,7],[12,12],[17,17]],4:[[7,7],[17,7],[7,17],[17,17]],5:[[7,7],[17,7],[12,12],[7,17],[17,17]],6:[[7,6.2],[17,6.2],[7,12],[17,12],[7,17.8],[17,17.8]]};
export const dieFace=value=>`<svg class="die-face" viewBox="0 0 24 24" aria-hidden="true">${(pipPositions[value]||[]).map(([x,y])=>`<circle cx="${x}" cy="${y}" r="${value===1?2.35:1.85}" fill="${value===1?'var(--accent)':'currentColor'}"/>`).join('')}</svg>`;

// Original, code-drawn resource artwork. No CATAN reference images are embedded.
const illustrations={
  wood:'<ellipse cx="32" cy="55" rx="25" ry="5" fill="#244e3c" opacity=".15"/><path d="M16 35h7v19h-7zM40 34h7v20h-7zM28 31h8v27h-8z" fill="#8e6240"/><path d="m19 5 14 29H5Z" fill="#438965"/><path d="m19 16 16 27H3Z" fill="#397456"/><path d="m44 8 14 27H30Z" fill="#48936d"/><path d="m44 19 16 26H28Z" fill="#3e7e5e"/><path d="m32 1 15 31H17Z" fill="#418563"/><path d="m32 13 18 30H14Z" fill="#2c5942"/><path d="m32 23 20 30H12Z" fill="#346a4e"/><path d="m32 9-6 13h6M19 13l-5 12h5" stroke="#9ac58b" stroke-width="2" fill="none"/>',
  brick:'<ellipse cx="32" cy="56" rx="27" ry="4" fill="#82482d" opacity=".16"/><path d="m5 40 18-9 16 8-18 10Z" fill="#bf8167"/><path d="m5 40 16 9v12L5 52Z" fill="#ae674a"/><path d="m21 49 18-10v12L21 61Z" fill="#91563e"/><path d="m29 39 18-9 14 8-18 10Z" fill="#ba785d"/><path d="m29 39 14 9v12l-14-9Z" fill="#b46c4e"/><path d="m43 48 18-10v12L43 60Z" fill="#8a523b"/><path d="m15 23 20-10 17 9-20 11Z" fill="#c0846b"/><path d="m15 23 17 10v13L15 36Z" fill="#b77255"/><path d="m32 33 20-11v13L32 46Z" fill="#995a41"/><path d="m19 24 15 7 13-7" fill="none" stroke="#f7d0a8" stroke-width="2"/>',
  sheep:'<ellipse cx="31" cy="56" rx="26" ry="4" fill="#516a31" opacity=".15"/><path d="M16 40v16h5l3-16M39 40l2 16h5V40" fill="#4b632e"/><path d="M47 21c8-3 15 1 14 8-1 8-8 14-13 11L39 29Z" fill="#66863e"/><path d="m51 24 9-7-1 12M47 25l-7-7 1 12" fill="#7ba24b"/><path d="M10 25a10 10 0 0 1 9-13 11 11 0 0 1 18-3 10 10 0 0 1 13 13 12 12 0 0 1-1 20 12 12 0 0 1-16 7 11 11 0 0 1-16-3A12 12 0 0 1 10 25Z" fill="#fffdf0" stroke="#d5dcc0" stroke-width="2"/><path d="M17 23q-4 6 2 9M29 14q-6 4-3 9M35 31q6 3 4 9" fill="none" stroke="#e1e4cc" stroke-width="3" stroke-linecap="round"/><circle cx="54" cy="28" r="2" fill="#223b34"/>',
  wheat:'<ellipse cx="32" cy="57" rx="23" ry="3" fill="#856920" opacity=".15"/><path d="M30 58 20 13M32 58V5M34 58l12-43" stroke="#927323" stroke-width="3" fill="none" stroke-linecap="round"/><g fill="#a28027"><path d="M30 16Q18 13 21 4q11 1 9 12M31 26q-13-2-11-12 12 0 11 12M32 37q-13-1-12-12 12 0 12 12M32 18Q44 13 41 4q-11 2-9 14M32 29q13-2 12-13-12 1-12 13M33 40q14-2 13-13-12 0-13 13M22 27Q9 23 10 14q11 1 12 13M25 40q-14-4-13-14 13 2 13 14M42 33q13-2 13-12-11 0-13 12M39 46q14 0 17-10-11-3-17 10"/></g><path d="m23 52 19-4-2 8-16 2Z" fill="#b57a3e"/><path d="M32 6v34M19 16l6 23M47 25l-6 17" stroke="#f3d681" stroke-width="1.5"/>',
  ore:'<ellipse cx="32" cy="57" rx="27" ry="4" fill="#405c68" opacity=".15"/><path d="m5 44 9-25 20-9 20 18 8 23-27 9Z" fill="#637e8c"/><path d="m14 19 10 24 10-33Z" fill="#c0d0cb"/><path d="m14 19 10 24L5 44Z" fill="#5d7683"/><path d="m24 43 11 17L5 44Z" fill="#4e636e"/><path d="m34 10 5 29-15 4Z" fill="#7e97a4"/><path d="m34 10 20 18-15 11Z" fill="#d4dcd2"/><path d="m39 39 23 12-8-23Z" fill="#6c8997"/><path d="M24 43 35 60l27-9-23-12Z" fill="#566e7a"/><path d="m41 20 8 7-8 5M12 34l3-9" stroke="#e4e8dc" stroke-width="2" fill="none"/>',
};
export const resourceIllustration=(name,cls='')=>`<svg xmlns="http://www.w3.org/2000/svg" class="resource-illustration ${cls}" viewBox="0 0 64 64" aria-hidden="true">${illustrations[name]||illustrations.ore}</svg>`;
