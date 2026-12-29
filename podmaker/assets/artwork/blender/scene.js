// Builds the "midnight" cover in an empty scene. Positions are written in pixels of
// the 1400 px cover, so they can be read straight off the artwork.
export function buildScene({ TINT = 0.62, BEVEL = 0.11, STUDIO_SCALE = 1.6, samples = 256, engine = 'CYCLES' } = {}) {
  const S = C.scene;

  const PX = 465;
  const CAM_DISTANCE = 8;
  const HORIZON = 1010;
  const CAM_HEIGHT = 0.333;

  const at = (px, py, y = 0) => {
    const k = (CAM_DISTANCE + y) / CAM_DISTANCE / PX;
    return [(px - 700) * k, y, CAM_HEIGHT + (HORIZON - py) * k];
  };
  const toLinear = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  const linear = (hex) => [1, 3, 5].map((i) => toLinear(parseInt(hex.slice(i, i + 2), 16) / 255));
  const rgba = (hex) => [...linear(hex), 1];

  function nodeKit(nt) {
    const node = (type, inputs = {}, props = {}) => {
      const n = nt.nodes.new(type);
      for (const [k, v] of Object.entries(props)) n[k] = v;
      for (const [k, v] of Object.entries(inputs)) {
        const socket = /^\d+$/.test(k) ? n.inputs[Number(k)] : n.inputs.get(k);
        if (v?.from) nt.links.new(v.from, socket);
        else socket.default_value = v;
      }
      return n;
    };
    const out = (n, socket) => ({ from: socket === undefined ? n.outputs[0] : n.outputs.get(socket) });
    return { node, out };
  }

  function material(name, build) {
    const mat = D.materials.new(name);
    mat.use_nodes = true;
    const nt = mat.node_tree;
    nt.nodes.clear();
    const { node, out } = nodeKit(nt);
    const surface = build(node, out);
    nt.links.new(surface.outputs[0], node('ShaderNodeOutputMaterial').inputs.get('Surface'));
    return mat;
  }

  function mesh(name, verts, faces, mat) {
    const me = D.meshes.new(name);
    me.from_pydata(verts, [], faces);
    me.update();
    me.shade_smooth();
    const ob = D.objects.new(name, me);
    S.collection.objects.link(ob);
    me.materials.append(mat);
    return ob;
  }

  // --- Outlines ---------------------------------------------------------------

  const SIDE = 128;
  const SEGMENTS = 8 * SIDE;
  const smooth = (a, b, x) => {
    const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
  };
  const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);

  // Clockwise from the top of the right side. Every outline uses the same indexing, so
  // point i of one lies straight across the rim from point i of the next.
  function outline({ left, right, top, bottom, topRadius, bottomRadius, bottomPower, flare }) {
    const steps = Array.from({ length: SIDE }, (_, i) => i / SIDE);
    const side = (a, b) => steps.map((t) => mix(a, b, t));
    const corner = (cx, cy, sx, sy, radius, power, start) =>
      steps.map((t) => {
        const a = start + (t * Math.PI) / 2;
        return [
          cx + sx * radius * Math.abs(Math.cos(a)) ** (2 / power),
          cy + sy * radius * Math.abs(Math.sin(a)) ** (2 / power),
        ];
      });
    const [t, b] = [topRadius, bottomRadius];
    return [
      ...side([right, top + t], [right, bottom - b]),
      ...corner(right - b, bottom - b, 1, 1, b, bottomPower, 0),
      ...side([right - b, bottom], [left + b, bottom]),
      ...corner(left + b, bottom - b, -1, 1, b, bottomPower, Math.PI / 2),
      ...side([left, bottom - b], [left, top + t]),
      ...corner(left + t, top + t, -1, -1, t, 2, 0),
      ...side([left + t, top], [right - t, top]),
      ...corner(right - t, top + t, 1, -1, t, 2, Math.PI / 2),
    ].map(([x, y]) => [
      x + Math.sign(x - 700) * flare * smooth(480, 930, y) * Math.min(1, Math.abs(x - 700) / 300),
      y,
    ]);
  }

  const OUTER = outline({ left: 230, right: 1166, top: 224, bottom: 1122, topRadius: 230, bottomRadius: 205, bottomPower: 2.35, flare: 14 });
  const GROOVE = outline({ left: 281, right: 1117, top: 270, bottom: 1059, topRadius: 205, bottomRadius: 190, bottomPower: 2.35, flare: 7 });
  const INNER = outline({ left: 291, right: 1109, top: 280, bottom: 1041, topRadius: 205, bottomRadius: 200, bottomPower: 2, flare: 2 });

  function loft(name, rings, closed, mat, colors) {
    const verts = rings.flat();
    const faces = [];
    const count = closed ? rings.length : rings.length - 1;
    for (let j = 0; j < count; j++) {
      const k = (j + 1) % rings.length;
      for (let i = 0; i < SEGMENTS; i++) {
        const n = (i + 1) % SEGMENTS;
        faces.push([j * SEGMENTS + i, k * SEGMENTS + i, k * SEGMENTS + n, j * SEGMENTS + n]);
      }
    }
    const ob = mesh(name, verts, faces, mat);
    const attribute = ob.data.attributes.new('Gel', 'FLOAT_COLOR', 'POINT');
    attribute.data.foreach_set('color', Float32Array.from(colors.flat().flatMap(([r, g, b, a = 1]) => [toLinear(r), toLinear(g), toLinear(b), a])));
    return ob;
  }

  // --- Palette ----------------------------------------------------------------

  // Colour stops read off the original cover, evenly spaced along each outline.
  const stops = (rows) => rows.join(' ').split(' ').map((hex) => [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255));
  // Each entry is one lap of the rim at a fixed distance across it (see ACROSS).
  const RIM = [
    [0.16, stops([
      '8e7e9d 8c85a4 877e9c 736995 6c6392 696191 717096 746b91 7c7192 7f7999 87809c 9e93a1 7e7ba9 7974a1 7e79a1 64679c',
      '626398 a08185 6d6079 706b84 8a7b78 e3decf f6f1e8 a58c85 b99594 94757e 665975 474777 3f58ba 384370 f3dbc1 cec5b8',
      'dcf6fa e3f3fb 98a0cd 7279b8 6a71b8 8483c4 b7a3d7 f5e2ea fdfdfb f1daef b297db 6761af 454796 434589 615a9c e2ccf5',
      'af9cb3 584f65 d6b58b 3a3c61 5963c1 7b86ec 807cdb dbd0e2 f9f9f8 fbfcfc f7fbfa efe6ea ddd7e2 8081ba 5c6093 76769d',
      '919ed0 7b91e2 90a3de 98a6e5 a3a3d6 8c98db 7595e4 7e98e0 bab8d4 a2a3cc 8082b7 7473af 8e80a8 d7c4ce d6d9e7 bfb6e9',
      'e9d4df f7f1e4 fcfefe e3f7fd 7dc9fd 386be5 1f36a3 af9fa2 44519f 485495 92869f 7179a5 465b91 2b408d 1b2d6b 202f6a',
      '1c2f66 4360c2 293979 344283 414c8a 505a97 6168a4 6e75b0 777bb5 7d85bc 8993c9 9ba6d8 aeb9e8 d1d9fd e4effd f7fbfd',
      'fcfefd d5e1f4 8b9dc7 6576ab adb9d7 f9f6ef ecdac1 78789e 5f639c 775c90 40579b 3e4b98 5d61ba 9a83c2 b2a5a4 9d9190',
    ])],
    [0.3, stops([
      '6e76ae 7a7ea8 6b719e 9791a1 878da0 5d67a8 4f5ea6 5c6daa 8b83ae 73709d ab98a1 ad97a5 a793b6 b2abca 6195ef baafd4',
      '476fd7 426eca 3b59ad 3b4b82 815f64 5e4f5f 545e9a 5f6896 555d97 685e84 766667 8b8676 eddf84 6b645f 373351 2f4ab6',
      '9cdefe f8fcf0 9190d4 7073cc 6672cc 7e8de6 bfccfb fbfbf8 fefffb f9f0f0 b0a5ee 656aca 484aae 423e93 7155a1 e5c5f4',
      '576bfc 22246c 847964 333f9c 1835b6 6b6dcb 73658e 6a5a81 6c659d 7c6f9e caaea0 625a7e 595479 7087c7 8dbefc ccc4fc',
      'c3a3fd dec1e6 d2e6f6 829cef b1b5e0 99aae0 8488bd 6273b9 617bca 5974c6 616aaa 575490 5d5390 947b89 7d8dd4 7a8de5',
      '6a6dcb 9e86a8 d5b18e d1cdb4 5172ce 1f2e7b 30335d 5c5080 4b4d8c 8f8492 fbfced f2fcfb 6aabfd 3e4e75 14274e 112547',
      '233761 3850b0 334289 384481 424e87 525e94 666da1 8185b5 9798c4 a2a4ce b5b6de c1c2e9 cdcdf3 d7d9fa d8e3fd ddebfd',
      'f8fdfc 93a4c8 677ca7 6571a5 6b8ad9 c4c2f7 bec6dd 788bb8 6567a5 4f5f94 404378 43518e 6069a9 8e8b9c 9b8e9c 837eb1',
    ])],
    [0.44, stops([
      '6c6eb4 616fb5 8a99a0 808fab 6d6daf 5b69b5 6671b4 5983bc 718bad afa3a4 a58ab1 8476b3 7c6cb8 917fc4 debed5 6ebcff',
      'f4d8d5 ccddf3 7c9cfe ab83d5 966dc7 d5a1a3 faeaa6 dcae8b 7b5d7a 55436b 523b66 3a4790 2c2b44 4c3436 2e2c53 3449a9',
      '8ad5fe fde7ee a798c7 7678c6 6b71cb 7e80e1 b5a5fb f9d6fc fde7fd eec1f9 9781ec 615fd5 4849b8 4440a5 614ebb ada4f5',
      '4356ee 1d2264 221d36 4b3839 211f61 675f84 404ae3 5d83fd c5eefe fcfffd e0f9fa 8cc8fe 9a9efd 9fa9fe b1bbfd d9c1fd',
      'fcf9ee 7caffe 8b99f4 8289de 7881cf 788cdc 7e94ea 838dd6 4968c7 3d5fbf 3d57ad 4e5c94 6f6487 826d90 9a8e96 4769c0',
      '4963b5 5860a2 787088 837784 35418c 1b2a58 272f60 2d4572 4654a0 7d8ddd dcfbfb 90cafe 4578f4 3b4978 142654 122243',
      '132441 536ab4 273361 1f2c4b 373f5d 6a6877 afa29f decfc0 ece1d0 e6dacf dad0d5 b2b0d1 97a0d0 a6b2e3 cfdafb ccd9f8',
      'b9c4e5 7586aa 6577a5 6471a8 5c7bcd 8a95ec c0d0ee 92a7dc 6477be 59689e 344780 394473 47558a 826b9e 866ea1 7267af',
    ])],
    [0.58, stops([
      '666bbe 698db6 8193ad 726fba 6864bd 6169bd 486fcf 4286ce 7ea6bd a7a8af 8d8abb 7d72b9 7567b6 7c6dc4 a388db d1c2ee',
      '7aabfe fdf8e2 bbe3fb 978be7 9c7ccd e8c4a1 fada9c c9887d 64546c 564165 5b406a 41456f 46323c 2b1d39 2d2c5b 2a4da0',
      '95d1f4 fbdcf5 ba9fc6 6a71cc 6476dd 8891fa d4c6fd feefff fdfcfc f3d7fd aea3fb 6c70ef 4655da 3c45c0 6552bb a29dee',
      '2d43d2 1d2066 1d193b 3d2a32 3b2942 564055 4746b0 464fe5 5f8bfe ace9fd fcfffc acebfe a9aefe bfd0fe dee4fe fcfcef',
      '8db7ff 8ca5fe 818bea 7980d7 717ed4 718bdc 7391dd 5e80e4 476fdc 325dcb 3956b6 4957a2 7c6b93 9c828e 9f9594 486dbd',
      '3a5db1 4355a0 5c6190 76707d 29355e 1a1e5f 172064 253682 3f58c3 7db7ff ade3ff 69a1fe 345fdd 304085 19256b 152147',
      '152340 1d2b4c 5776a1 31446e 333f59 424960 51556a 5f6176 6a6a7f 676880 676a86 6a718f 71799c 7884a8 7686a9 6f7fa0',
      '717fa2 63739a 6a79a2 5a6fae 5774cc 6c8adb b4bcf8 b2cbf0 7c92cc 5c67b6 3e4e82 2e3e75 41527e 9c8099 8a73a5 776bb6',
    ])],
    [0.72, stops([
      '647cc6 6496bf 888ab1 706fbe 6864c5 5767ca 486cd7 4382dc 6ca1d5 94a2c1 8b8ebf 857abe 7f6cbe 816fc9 9b81e3 af9ff3',
      '819ffe e8d0e1 e0f4ea a4a6f3 9678e2 b89fbe fbc684 9c7175 6f5f62 594260 4f4254 342a3e 895133 473554 1f2e6a 2a56a0',
      '9cc2eb fcfbe6 9f90c6 6470cc 6476e1 858cf9 c2b3fe f3d0fe fddefe dec1fd a498fb 6870f3 4654dc 3a48c2 6353ac 9b82e2',
      '2b3fc6 1e2575 191b3a 382827 85513b 1d1e58 685c6d 4846c2 5d71fd 92cffe dffffa a1cdfe aebbfd e2f4fd fdf2fc f0e7e3',
      '9bb0fd 8ba5fa 8e9ded 8192e0 728fdf 6b91d9 4c86ec 4479f1 376de6 2e61d8 3457c9 4c58b9 866ba1 ac959e bca89d 5374bd',
      '3c5db5 4151a5 525a98 666584 222a55 1f1d56 43325a 5b5e7e 3d75f3 a6ddfd 7fb5fe 4e84ec 2a469e 253289 1a2564 16214e',
      '192440 1e2946 2f4072 24324d 2a3550 363f5b 434a67 4e5674 585f81 5b6488 5e6b8f 657397 6b7aa0 7385ad 7687ac 6d7c9f',
      '647396 5d6c93 67749e 526db0 6d75b2 587cd0 94a7f6 ced2f3 83abf7 8b98be 6d6492 34457c 3c4a7b b28d9c 8f7aac 7f79b7',
    ])],
    [0.86, stops([
      '6b77cd 6083d5 9c9daf 7387c1 5b6ec8 536acc 4674d6 4577e0 4e81e2 6996d6 8795bd 868abc 8c7cc4 9279d9 9d8dea 9aa4f4',
      '879bfe c6cae2 ebf1e4 aec3fb ab95f4 ae8ee3 eed49e 957070 6a505e 3f4967 26273d 5c3731 75473e 1d2a55 213876 3166b7',
      'f1caec fdf5de aba3d4 8e97db 7280e7 7884f1 a29cfd cbb6fd d9c8fe c0b1fe 9b90f9 7974ea 605dd9 4b4ccb 5d4fba b688c9',
      '3046ca 2c3286 1b2040 1e1a2f d28832 2b2260 1f244f 725183 6b6ee8 7dabfe a7ddfc 9db1fd b5d4fd e8f9fe f8dff9 f1f0e7',
      'b2c8fe 9ec3fe a8c2fc 8ea9f2 7c9fec 6197f4 4c8af8 3c7af5 3470ee 3269e1 3761d3 5662c2 a984a4 b594a5 cfbbb0 536bd2',
      '4156bd 4653ac 60679b 455672 1f2457 201d53 514669 3466cb 6091fd a0c7fd 7cadfe 3367e0 273a8c 2c3784 16286c 18214d',
      '1c2543 212b47 242f49 293652 3a4464 505778 6a6f8f 8487aa 9899bd a4a7cb b0b7dd bdc5e8 c1cdee c1cff1 adbee6 7e91b6',
      '657598 5f6c94 5e6b95 6171ab 6078b7 5a78cb 849eed d4cdfc a1b1fe 70a1e3 8f9eb8 44558e 374e84 8b8aa1 b48fac 847fbf',
    ])],
    [1.3, stops([
      '8680ba 7581be b3a3b7 c4adb2 a797ac 8980a5 6c6591 554a71 5d597e 5d4e73 65527a 907786 c4aa8f e5d3ad 564a63 444261',
      '3a3b5d 393c5f 55536c f5ddbe 483b3b 2f2427 1b2541 0d2548 baa06e 282633 443c42 434e84 819df7 8aa0f2 a7d4ff fcfbfb',
      'c7cbf2 5b8cdd 5080d1 517dc8 6e91ce b6c5d8 fcfcee fdfefa fefffd fefff2 f4e3c0 8a99bd 5272b4 3859aa 2a44bf 5673df',
      'd2c3fd faf7fb c1e2fc 6272d0 7073a8 3e3d64 957170 655e65 8c9ace 23386c 2c3151 3d383f c49a6e f5eebb 616575 333f7b',
      '33344f 30324b 48424f b09970 75645c 524b59 433f51 3a354d 4c4761 5c5569 9a8a8c c1a698 ceb19e e4c9ac ebd5b7 b49a97',
      '998796 9a91a7 8a93bb 6b649b 1f1f3b 101827 16212e 3e434f 4c546f 444d64 3c4051 3f425d 192136 172039 1c2241 1c2541',
      '202b45 2e3c63 556194 7980ae 9899bf afadcf c0bcdc cbcce9 d8d7f1 e2e4f9 eceffc f7f9fd fafefc fdfffc fdfffc fafdfd',
      'b4c5ea 7489b3 6579a4 5b729a 556d9c 4f6397 5a71ac 869cdf 697fca 5067b1 516199 465791 7699d4 8c9ac6 a28ab0 8e7eb4',
    ])],
    [1.7, stops([
      '9a90b4 b095a7 ddbdb6 b094a4 8b779c 82739c 7f73a2 7a6da1 4d4073 483868 4b3b64 4e3f5b 755969 b48f79 736379 5e597b',
      '4e4a65 444158 5e5a6a a39085 f1b36d 443733 1e181c 151113 131b30 112451 1d3265 283952 6e76fe 41b4fd e2f0fe e5e9ec',
      '9facde 4e6abe 475ea2 475a9c 4c5d9f 6067a3 8c7ea1 c2a4b6 d6b6c4 b59aac 716890 4d4e84 444687 393f89 313a8c 3847a8',
      '6f80fb e4cdf8 deeffd 4b61f0 272646 242643 1b276b 0d2262 0c285f 1d1e2b 2f2c36 52494f 9697ac b9a49c 9d8a92 515489',
      '424473 8b839d efe9df eee4d2 bcafa7 a5989d 9c8e99 968c9d 797ba0 6c7093 636686 61627a 58607c 5b6178 606278 5e6178',
      '847e8c a2949d 928192 92808d 867074 575058 5d5f6e 8eabc5 7e95c9 566487 404d6b 1f2a3f 1a263c 162133 1b253d 202d4b',
      '2d3c6a 505f9b 6974ac 7c83b2 878cb7 9498bf a0a3c9 acafd7 b8bee2 c3cbef cfd7f8 dee6fc f0f6fe fbfdfd fdfffc fcfefc',
      'eff5fe b3c5ec 869dc9 7d94c3 7a92c4 7890c6 9db5df d9dfed c6d0ea 719ce5 6182cb 5c6eaf 47558f 797eb2 877ba7 8e80a9',
    ])],
  ];
  // The same for the panel, by distance in from its edge as a fraction of its size.
  const PANEL = [
    [0.03, stops([
      '8683b9 8282b8 767db6 717bb3 737bb3 7d80b3 8684b3 8e8eb9 a79ec0 898cb9 e2c7be 98a0c2 9baed0 a9bbdd aad1fb d3eefd',
      'e9f7fc daf1fd bbdfff b0ccfe c0ccfd 8eaffd 709ffd 6e9bfe 78a0fd 94befd b0b7cc d2c2b7 a89fa5 d4c3bd fdfffc d8effe',
      'e6f8fc d4effd c1e5fd a9d4fb 8bb9ef 7aa6df 7098d1 6a8fc7 6482b4 6a7899 797d95 9296a7 c3cedf aec0dd 627daf 3e5390',
      '455485 505d8b 616c99 7a82b0 8d98c6 a4b0e0 bfcdf9 d6e3fd dce8fe dae8fe fcfefd f3f7fe bfc9f6 a0a8de 9697cf 8e89c2',
    ])],
    [0.08, stops([
      '7485c5 6f82c4 6a7fbd 687cb9 6779b4 6778b2 6577b0 627ab3 607db6 6583bb 7992c4 8ea6d2 a5bfe6 bad3f1 d8ebfa f2fcfd',
      'f7fdfc e2fafe c7ecfe b3dafd a6cdf9 96bef5 86aff2 7ca7f1 7da6f0 78a1e5 678bc2 5776a6 4e6894 5d6b8b 8b8d9f 7194c9',
      '6d95ce 5e85bb 5275a6 4d6e9d 486692 425e87 3d557b 3f567c 44577b 455578 455474 53607c 55617e 3f4d6a 2d3958 313e60',
      '3a456a 444f74 5b668f 757daa 8892c0 9faadc bbc9f8 d4e2fe dbe9fe cedffe c8dcfe e6effe e2edfe c2d5fd 99ace9 8090d1',
    ])],
    [0.14, stops([
      '96aeee 90a9ea 8aa2e5 889fe1 859bdc 8197d9 7790d2 728fd1 6b90cf 6c92d0 7299d5 78a0d8 7ca4d6 8bb2df a0c3ea b0d2f2',
      'b4d7f5 a4ccef 96c0e5 91b8db 8bafd2 80a3c8 7094bf 648ab9 6084b6 597bab 4e6c97 3f587e 35496b 324261 334361 334566',
      '2f4261 2e3e59 303d53 313b4f 333c4d 2d3649 283245 273144 262f43 262f43 232c3f 1e273b 1d273c 1f283d 222a40 29314a',
      '2e3751 39415d 4f5573 676c8c 767c9f 858cb5 97a3d2 b0bcec bfccf7 b4c5f5 a1b7f2 a0b9f3 a5bef6 b5ccfc b3cafb a2baf5',
    ])],
    [0.22, stops([
      '86a1e4 839bde 8098d9 7c95d4 7893cf 758fcb 738cc8 728ac6 6a8cc8 678cc8 6389c2 6289bd 648bbb 6c92be 739ac1 7ba1c7',
      '7ba1c6 799ec1 799ab6 7e97af 8092a7 788a9f 667b95 546b8a 475f81 415879 384c6a 30425c 2a3952 25334b 222f47 222d43',
      '232d40 262e3e 252d3c 252c3a 242b39 242a37 232935 222734 1f2532 1e2432 1b2230 19202f 192030 1c2334 21283a 262c3f',
      '2b3247 38415a 46506c 535e7e 606b8f 69749b 717ca6 7985b3 808fc4 8092c9 7b90cb 778fcb 7a95d5 7e9bdc 85a3e3 87a4e6',
    ])],
  ];
  const around = (row, i) => {
    const t = (i / SEGMENTS) * row.length;
    const k = Math.floor(t);
    return mix(row[k % row.length], row[(k + 1) % row.length], t - k);
  };

  // --- Materials --------------------------------------------------------------

  // Coloured softboxes in the dark, seen only by light that has passed through the rim.
  function studio(node, out) {
    const direction = node('ShaderNodeNewGeometry');
    const noise = node('ShaderNodeTexNoise', { Vector: out(direction, 'Incoming'), Scale: STUDIO_SCALE, Detail: 0, Distortion: 0.4 });
    const ramp = node('ShaderNodeValToRGB', { Fac: out(noise) });
    ramp.color_ramp.interpolation = 'EASE';
    const els = ramp.color_ramp.elements;
    [
      [0.27, '#ffc98a'], [0.76, '#ffc98a'], [0.32, '#0a0608'], [0.4, '#03050f'], [0.45, '#1433d0'], [0.49, '#5f8bff'],
      [0.515, '#f4f8ff'], [0.54, '#a58cff'], [0.6, '#2338d0'], [0.67, '#04060f'],
    ].forEach(([pos, hex], i) => {
      const e = i < 2 ? els[i] : els.new(pos);
      e.position = pos;
      e.color = rgba(hex);
    });
    return node('ShaderNodeEmission', { Color: out(ramp), Strength: 1.3 });
  }
  const throughGlass = (node, out) => out(node('ShaderNodeLightPath'), 'Is Transmission Ray');

  const rimGlass = material('Rim glass', (node, out) => {
    // Cycles has no spectral dispersion: one glass per channel, each with its own IOR.
    const channel = (color, ior) => node('ShaderNodeBsdfGlass', { Color: color, Roughness: 0.01, IOR: ior });
    const redGreen = node('ShaderNodeAddShader', { 0: out(channel([1, 0, 0, 1], 1.435)), 1: out(channel([0, 1, 0, 1], 1.455)) });
    const glass = node('ShaderNodeAddShader', { 0: out(redGreen), 1: out(channel([0, 0, 1, 1], 1.475)) });
    const gel = node('ShaderNodeAttribute', {}, { attribute_name: 'Gel' });
    const tint = node('ShaderNodeEmission', { Color: out(gel, 'Color') });
    return node('ShaderNodeMixShader', { 0: out(gel, 'Alpha'), 1: out(glass), 2: out(tint) });
  });

  const frostedGlass = material('Frosted glass', (node, out) => {
    const coord = node('ShaderNodeTexCoord');
    const noise = node('ShaderNodeTexNoise', { Vector: out(coord, 'Object'), Scale: 150, Detail: 2 });
    const sparkle = node('ShaderNodeMapRange', { Value: out(noise), 'From Min': 0.3, 'From Max': 0.7, 'To Min': 0.94, 'To Max': 1.05 });
    const bump = node('ShaderNodeBump', { Strength: 0.14, Distance: 0.01, Height: out(noise) });
    const gel = node('ShaderNodeAttribute', {}, { attribute_name: 'Gel' });
    return node('ShaderNodeBsdfPrincipled', {
      'Base Color': rgba('#0c1016'), Roughness: 0.36, IOR: 1.45, Normal: out(bump), 'Emission Color': out(gel, 'Color'), 'Emission Strength': out(sparkle),
    });
  });

  const floorMat = material('Wet floor', (node, out) => {
    const coord = node('ShaderNodeTexCoord');
    const stretch = node('ShaderNodeMapping', { Vector: out(coord, 'Object'), Scale: [0.6, 9, 1] });
    const ripple = node('ShaderNodeTexNoise', { Vector: out(stretch), Scale: 2, Detail: 3 });
    const bump = node('ShaderNodeBump', { Strength: 0.12, Distance: 0.02, Height: out(ripple) });
    return node('ShaderNodeBsdfPrincipled', {
      'Base Color': rgba('#b4b2b6'),
      Metallic: 0.85,
      Roughness: 0.27,
      Normal: out(bump),
    });
  });

  // Curtains of light: each hangs up from a wavering lower edge, and the space they hang in is
  // itself bent by drifting noise, which folds and swirls them. Time 0 is the cover.
  function aurora(node, out, uv) {
    const math = (operation, a, b) => out(node('ShaderNodeMath', b === undefined ? { 0: a } : { 0: a, 1: b }, { operation }));
    const add = (a, b) => math('ADD', a, b);
    const times = (a, b) => math('MULTIPLY', a, b);
    const range = (value, from, to, low, high) =>
      out(node('ShaderNodeMapRange', { Value: value, 'From Min': from, 'From Max': to, 'To Min': low, 'To Max': high }, { interpolation_type: 'SMOOTHSTEP' }));
    const time = out(node('ShaderNodeValue', {}, { name: 'Aurora time' }));
    const noise = (x, y, seed, speed, detail = 1) =>
      node('ShaderNodeTexNoise', { Vector: out(node('ShaderNodeCombineXYZ', { X: x, Y: y, Z: seed })), W: times(time, speed), Scale: 1, Detail: detail }, { noise_dimensions: '4D' });
    const centred = (n) => add(out(n), -0.5);

    const x = times(out(uv, 'X'), 1.42);
    const y = out(uv, 'Y');
    const bentX = add(x, times(centred(noise(times(x, 1.9), times(y, 2.2), 3, 0.16)), 1.15));
    const bentY = add(y, times(centred(noise(times(x, 1.7), times(y, 1.5), 11, 0.13)), 0.75));
    const curtain = (base, height, strength, seed, colors) => {
      const edge = add(base, times(centred(noise(times(bentX, 2.1), 0, seed, 0.12)), 0.8));
      const above = math('DIVIDE', math('SUBTRACT', bentY, edge), height);
      const body = times(range(above, -0.12, 0.08, 0, 1), math('EXPONENT', times(math('MAXIMUM', above, 0), -2.4)));
      const rays = range(out(noise(times(add(bentX, x), 5.5), times(y, 0.5), seed + 20, 0.3)), 0.28, 0.72, 0.45, 1.2);
      const patches = range(out(noise(times(bentX, 1.6), 0, seed + 40, 0.14)), 0.34, 0.62, 0.12, 1);
      const ramp = node('ShaderNodeValToRGB', { Fac: above });
      const els = ramp.color_ramp.elements;
      ramp.color_ramp.interpolation = 'EASE';
      colors.forEach((hex, i) => {
        const e = i < 2 ? els[i] : els.new(0.35);
        e.position = [0, 1, 0.35][i];
        e.color = rgba(hex);
      });
      return node('ShaderNodeEmission', { Color: out(ramp), Strength: times(times(times(body, rays), patches), strength) });
    };
    return [
      curtain(0.3, 0.55, 0.42, 5, ['#4dffb4', '#7d3cff', '#2fb6e0']),
      curtain(0.55, 0.45, 0.3, 57, ['#38e6d0', '#c04dff', '#5a6cff']),
    ];
  }

  const backdropMat = material('Backdrop', (node, out) => {
    const coord = node('ShaderNodeTexCoord');
    const uv = node('ShaderNodeSeparateXYZ', { Vector: out(coord, 'Generated') });
    const ramp = (value, stops) => {
      const n = node('ShaderNodeValToRGB', { Fac: value });
      const els = n.color_ramp.elements;
      n.color_ramp.interpolation = 'EASE';
      stops.forEach(([pos, color], i) => {
        const e = i < 2 ? els[i] : els.new(pos);
        e.position = pos;
        e.color = color;
      });
      return n;
    };
    const top = ramp(out(uv, 'X'), [[0, rgba('#000106')], [1, rgba('#2a3e55')], [0.32, rgba('#020915')], [0.74, rgba('#2f4560')]]);
    const bottom = ramp(out(uv, 'X'), [[0, rgba('#1c3a54')], [1, rgba('#385673')], [0.5, rgba('#26465f')]]);
    const mix = node('ShaderNodeMix', { Factor: out(node('ShaderNodeMapRange', { Value: out(uv, 'Y'), 'From Max': 0.45 }, { interpolation_type: 'SMOOTHSTEP' })) }, { data_type: 'RGBA' });
    const link = (n, name, socket) => mix.id_data.links.new(n.outputs[0], mix.inputs.get(name));
    link(bottom, 'A');
    link(top, 'B');
    const flat = node('ShaderNodeVectorMath', { 0: out(coord, 'Generated'), 1: [1, 1, 0] }, { operation: 'MULTIPLY' });
    const glow = (centre, radius, strength, name) => {
      const distance = node('ShaderNodeVectorMath', { 0: out(flat), 1: [...centre, 0] }, { operation: 'DISTANCE' });
      const falloff = node('ShaderNodeMapRange', { Value: out(distance, 'Value'), 'From Max': radius, 'To Min': strength, 'To Max': 0 }, { interpolation_type: 'SMOOTHERSTEP', name });
      return node('ShaderNodeEmission', { Color: rgba('#a9c4ee'), Strength: out(falloff) });
    };
    const wall = node('ShaderNodeEmission', { Color: { from: mix.outputs.get('Result') }, Strength: 0.55 });
    // The floor spill hides behind the tile and only shows as light spilling onto the floor.
    const lights = [glow([0.66, 0.74], 0.42, 0.01, 'Wide glow'), glow([0.64, 0.68], 0.23, 0.06, 'Top glow'), glow([0.6, 0.06], 0.22, 1.1, 'Floor spill'), ...aurora(node, out, uv)]
      .reduce((sum, light) => node('ShaderNodeAddShader', { 0: out(sum), 1: out(light) }));
    const seen = node('ShaderNodeAddShader', { 0: out(wall), 1: out(lights) });
    const lit = node('ShaderNodeMixShader', { 0: throughGlass(node, out), 1: out(seen), 2: out(studio(node, out)) });
    // Fades the whole backdrop to black at 0, for the animation.
    return node('ShaderNodeMixShader', { 0: 1, 2: out(lit) }, { name: 'House lights' });
  });

  // --- Set --------------------------------------------------------------------

  const FAR = 30;
  const [bx0, , bz1] = at(-60, -60, FAR);
  const [bx1] = at(1460, 0, FAR);
  const backdrop = mesh('Backdrop', [[0, 0, 0], [bx1 - bx0, 0, 0], [bx1 - bx0, bz1, 0], [0, bz1, 0]], [[0, 1, 2, 3]], backdropMat);
  backdrop.location = [bx0, FAR, 0];
  backdrop.rotation_euler = [Math.PI / 2, 0, 0];
  mesh('Floor', [[-40, -12, 0], [40, -12, 0], [40, FAR, 0], [-40, FAR, 0]], [[0, 1, 2, 3]], floorMat);

  // --- Glass tile -------------------------------------------------------------

  // Distance across the rim: 0 is the outline, 1 the groove, 2 the edge of the panel.
  const ACROSS = [
    0, 0.03, 0.06, 0.09, 0.13, 0.18, 0.24, 0.32, 0.42, 0.52, 0.62, 0.72, 0.8, 0.88, 0.92, 0.95, 0.98, 1,
    1.03, 1.08, 1.15, 1.25, 1.4, 1.5, 1.6, 1.7, 1.78, 1.84, 1.9, 1.95, 2,
  ];
  const GOLD = [1, 0.93, 0.82];
  const ICE = [0.72, 0.82, 1];
  const INK = [0.05, 0.06, 0.12];

  function sample(rows, v, i) {
    const k = rows.findIndex(([at]) => at >= v);
    if (k === 0) return around(rows[0][1], i);
    if (k < 0) return around(rows.at(-1)[1], i);
    const [[from, a], [to, b]] = [rows[k - 1], rows[k]];
    return mix(around(a, i), around(b, i), smooth(from, to, v));
  }

  const vivid = (c) => {
    const grey = (c[0] + c[1] + c[2]) / 3;
    return c.map((x) => Math.min(1, Math.max(0, (grey + (x - grey) * 1.12 - 0.5) * 1.2 + 0.52)));
  };

  function rimColor(v, i) {
    if (v <= 1) {
      const inked = mix(vivid(sample(RIM, v, i)), INK, 0.55 * smooth(0.13, 0.09, v));
      const outlined = mix(inked, GOLD, 0.85 * smooth(0.06, 0.02, v));
      return mix(outlined, ICE, 0.35 * smooth(0.92, 0.98, v));
    }
    const channel = mix(ICE, sample(RIM, v, i), 0.65 + 0.35 * smooth(1, 1.1, v));
    return mix(channel, GOLD, 0.5 * smooth(1.8, 1.94, v));
  }
  const rimPoint = (v, i, y) => at(...(v <= 1 ? mix(OUTER[i], GROOVE[i], v) : mix(GROOVE[i], INNER[i], v - 1)), y);
  // A broad convex bevel, a crease at the groove, then a small lip around the panel.
  const rimHeight = (v) => (v <= 1 ? 0.02 + BEVEL * Math.sin((Math.PI / 2) * Math.min(1, v * 1.25)) - 0.03 * smooth(0.8, 1, v) : BEVEL - 0.01 + 0.02 * Math.sin(Math.PI * (v - 1)) - 0.04 * (v - 1));
  const ring = (make) => Array.from({ length: SEGMENTS }, (_, i) => make(i));
  const front = ACROSS.map((v) => ring((i) => rimPoint(v, i, -rimHeight(v))));
  const back = [2, 1.6, 1.2, 0.9, 0.7, 0.5, 0.35, 0.22, 0.12, 0.05].map((v) => ring((i) => rimPoint(v, i, v > 1 ? 0.24 : 0.24 * (1 - (1 - v) ** 2.2) ** 0.6)));
  const rimRings = [...front, ...back];
  const rimColors = [
    ...ACROSS.map((v) => ring((i) => [...rimColor(v, i), Math.max(TINT, 0.95 * smooth(0.06, 0.02, v), 0.7 * smooth(1.8, 1.94, v))])),
    ...back.map(() => ring(() => [...INK, 0])),
  ];
  const rimObject = loft('Glass rim', rimRings, true, rimGlass, rimColors);

  // Neil Armstrong, 20 July 1969: "giant leap for mankind". Times are in seconds.
  const CLIP = { file: 'apollo-11-one-small-step.wav', from: 21.6, to: 23.9 };

  function readWav(path) {
    const bytes = fs.read_bytes(path);
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const chunks = {};
    for (let p = 12; p + 8 <= view.byteLength; ) {
      const size = view.getUint32(p + 4, true);
      chunks[String.fromCharCode(...bytes.subarray(p, p + 4))] = { start: p + 8, size };
      p += 8 + size + (size % 2);
    }
    const format = chunks['fmt '].start;
    const [codec, channels, bits] = [0, 2, 14].map((offset) => view.getUint16(format + offset, true));
    if (codec !== 1 || channels !== 1 || ![8, 16].includes(bits)) throw new Error('Expected a mono 8 or 16-bit PCM WAV');
    const { start, size } = chunks.data;
    const read = bits === 8 ? (i) => (view.getUint8(start + i) - 128) / 128 : (i) => view.getInt16(start + 2 * i, true) / 32768;
    return { rate: view.getUint32(format + 4, true), samples: Float32Array.from({ length: size / (bits / 8) }, (_, i) => read(i)) };
  }

  // Second-order Butterworth. The recording carries mains hum that would lift every quiet bar.
  function highpass(samples, rate, cutoff) {
    const w = (2 * Math.PI * cutoff) / rate;
    const alpha = Math.sin(w) / Math.SQRT2;
    const [b, a1, a2] = [(1 + Math.cos(w)) / 2, -2 * Math.cos(w), 1 - alpha].map((c) => c / (1 + alpha));
    let [x1, x2, y1, y2] = [0, 0, 0, 0];
    return samples.map((x) => {
      const y = b * (x - 2 * x1 + x2) - a1 * y1 - a2 * y2;
      [x2, x1, y2, y1] = [x1, x, y1, y];
      return y;
    });
  }

  const RECORDING = (() => {
    const { rate, samples } = readWav(CLIP.file);
    return { rate, samples: highpass(highpass(samples, rate, 300), rate, 300) };
  })();
  // Loudness (RMS) between two times in the recording.
  function rms(from, to) {
    const slice = RECORDING.samples.slice(Math.round(from * RECORDING.rate), Math.round(to * RECORDING.rate));
    return Math.sqrt(slice.reduce((sum, x) => sum + x * x, 0) / slice.length);
  }

  const WAVE = { left: 397, y: 660, count: 19, width: 17, gap: 9, tallest: 272 };
  const PITCH = WAVE.width + WAVE.gap;
  const WAVE_X = WAVE.left + (WAVE.count * PITCH - WAVE.gap) / 2;
  const SLICE = (CLIP.to - CLIP.from) / WAVE.count;
  const SLICES = Array.from({ length: WAVE.count }, (_, i) => rms(CLIP.from + i * SLICE, CLIP.from + (i + 1) * SLICE));
  const PEAK = Math.max(...SLICES);
  const LEVELS = SLICES.map((level) => level / PEAK);
  // Bars as [x, top, bottom, width]. Slot 0 is the leftmost; a slot need not be whole.
  function barAt(slot, level, grow = 1) {
    const reach = Math.max(WAVE.width / 2, level * WAVE.tallest) * grow;
    return [WAVE.left + WAVE.width / 2 + slot * PITCH, WAVE.y - reach, WAVE.y + reach, WAVE.width * grow];
  }
  const BARS = LEVELS.map((level, i) => barAt(i, level));
  const ORB = { x: 953, y: WAVE.y, radius: 58 };

  function panelBase(px, py, scale, i) {
    const across = smooth(380, 1040, px);
    const down = smooth(320, 980, py);
    const field = mix(
      mix([0.11, 0.135, 0.19], [0.44, 0.49, 0.66], across),
      mix([0.17, 0.225, 0.32], [0.38, 0.5, 0.65], across),
      down,
    );
    return mix(field, sample(PANEL, 1 - scale, i), smooth(0.5, 0.78, scale)).map((c) => 0.92 * c);
  }

  // Light the waveform and orb cast on the panel.
  function addGlow(base, px, py, bars, orbGlow = 1, orbSwell = 1) {
    // A soft minimum, so the halo follows the waveform without creasing between bars.
    let near = 0;
    for (const [x, top, bottom, width] of bars) {
      const aside = Math.abs(px - x);
      if (aside < 260) near += (width / WAVE.width) * Math.exp(-Math.hypot(aside, Math.max(top - py, 0, py - bottom)) / 26);
    }
    const warm = Math.min(1, ((near * PITCH) / 32) ** 0.62 * 0.75);
    const glowing = base.map((c, k) => Math.min(1, c + [0.5, 0.33, 0.15][k] * warm));

    const ringGlow = 0.8 * Math.exp(-Math.max(0, Math.hypot(px - ORB.x, py - ORB.y) - ORB.radius * orbSwell) / (17 * orbSwell ** 3));
    const spill = 0.5 * smooth(96, 30, Math.hypot(px - ORB.x, py - ORB.y - 44));
    return mix(glowing, [0.93, 0.3, 0.34], Math.min(1, Math.max(ringGlow, spill) * orbGlow));
  }

  const PANEL_DEPTH = 0.2;
  const centre = [701, 660];
  const PANEL_RINGS = 161;
  const panelRings = Array.from({ length: PANEL_RINGS }, (_, j) => {
    // Spaced by arc across the edge, so rings bunch up where the panel curves.
    const t = (j / (PANEL_RINGS - 1)) * 2 - 1;
    const scale = Math.max(Math.sin((1 - Math.abs(t)) * (Math.PI / 2)), 1e-4);
    const y = Math.sign(t) * PANEL_DEPTH * Math.sqrt(1 - scale ** 4);
    return { scale, y, points: INNER.map((p) => mix(centre, p, scale)) };
  });
  const panelObject = loft(
    'Frosted panel',
    panelRings.map(({ y, points }) => points.map(([px, py]) => at(px, py, y))),
    false,
    frostedGlass,
    panelRings.map(({ scale, points }) => points.map(([px, py], i) => addGlow(panelBase(px, py, scale, i), px, py, BARS))),
  );

  // --- Waveform ---------------------------------------------------------------

  const WAVE_Y = -0.27;
  // Hottest in the middle of the waveform, cooling to a dimmer peach at both ends.
  const waveMat = material('Waveform light', (node, out) => {
    const place = node('ShaderNodeSeparateXYZ', { Vector: out(node('ShaderNodeNewGeometry'), 'Position') });
    const offset = node('ShaderNodeMath', { 0: out(place, 'X'), 1: at(WAVE_X, 0, WAVE_Y)[0] }, { operation: 'SUBTRACT' });
    const distance = node('ShaderNodeMath', { 0: out(offset) }, { operation: 'ABSOLUTE' });
    const heat = node('ShaderNodeMapRange', { Value: out(distance), 'From Min': 0.1, 'From Max': 0.5, 'To Min': 1, 'To Max': 0 }, { interpolation_type: 'SMOOTHSTEP' });
    const color = node('ShaderNodeMix', { Factor: out(heat) }, { data_type: 'RGBA' });
    color.inputs.get('A').default_value = rgba('#ffe6cc');
    color.inputs.get('B').default_value = [1, 0.86, 0.54, 1];
    const strength = node('ShaderNodeMapRange', { Value: out(heat), 'To Min': 1, 'To Max': 1.45 });
    return node('ShaderNodeEmission', { Color: out(color, 'Result'), Strength: out(strength) });
  });

  function shapeBar(curve, [x, top, bottom, width]) {
    curve.bevel_depth = width / 2 / PX;
    const steps = 10;
    const cap = Array.from({ length: steps + 1 }, (_, i) => (i / steps) * (Math.PI / 2));
    const stops = [
      ...cap.map((a) => [top + (width / 2) * (1 - Math.cos(a)), Math.sin(a)]),
      ...cap.toReversed().map((a) => [bottom - (width / 2) * (1 - Math.cos(a)), Math.sin(a)]),
    ];
    const spline = curve.splines[0] ?? curve.splines.new('POLY');
    if (spline.points.length < stops.length) spline.points.add(stops.length - spline.points.length);
    stops.forEach(([y, r], i) => {
      spline.points[i].co = [...at(x, y, WAVE_Y), 1];
      spline.points[i].radius = Math.max(r, 0.001);
    });
  }

  function addBar(name, bar) {
    const curve = D.curves.new(name, 'CURVE');
    curve.dimensions = '3D';
    curve.bevel_resolution = 8;
    shapeBar(curve, bar);
    curve.materials.append(waveMat);
    const ob = D.objects.new(name, curve);
    S.collection.objects.link(ob);
    return ob;
  }
  const barObjects = BARS.map((bar, i) => addBar(`Bar ${i + 1}`, bar));

  const bead = material('Red orb', (node, out) => {
    const normal = node('ShaderNodeNewGeometry');
    const height = node('ShaderNodeSeparateXYZ', { Vector: out(normal, 'Normal') });
    const body = node('ShaderNodeValToRGB', { Fac: out(node('ShaderNodeMapRange', { Value: out(height, 'Z'), 'From Min': -1, 'From Max': 1 })) });
    body.color_ramp.elements[0].color = rgba('#fb5f5c');
    body.color_ramp.elements[0].position = 0.15;
    body.color_ramp.elements[1].color = rgba('#fc9a9e');

    const towards = Vector([0.08, -0.62, 0.78]).normalized().toArray();
    const aligned = node('ShaderNodeVectorMath', { 0: out(normal, 'Normal'), 1: towards }, { operation: 'DOT_PRODUCT' });
    const hot = node('ShaderNodeMapRange', { Value: out(aligned, 'Value'), 'From Min': 0.9, 'From Max': 1 }, { interpolation_type: 'SMOOTHERSTEP' });
    const facing = node('ShaderNodeLayerWeight', { Blend: 0.5 });
    const edge = node('ShaderNodeMapRange', { Value: out(facing, 'Facing'), 'From Min': 0.74, 'From Max': 0.95, 'To Max': 0.6 }, { interpolation_type: 'SMOOTHSTEP' });

    const glow = node('ShaderNodeEmission', { Color: out(body) }, { name: 'Orb light' });
    const spot = node('ShaderNodeEmission', { Color: rgba('#fff4f4') });
    const rimLine = node('ShaderNodeEmission', { Color: rgba('#ffc4b4') });
    const lit = node('ShaderNodeMixShader', { 0: out(hot), 1: out(glow), 2: out(spot) });
    return node('ShaderNodeMixShader', { 0: out(edge), 1: out(lit), 2: out(rimLine) });
  });
  bpy.ops.mesh.primitive_uv_sphere_add({ segments: 96, ring_count: 48, radius: ORB.radius / PX, location: at(ORB.x, ORB.y, WAVE_Y - 0.03) });
  const ball = C.active_object;
  ball.name = 'Red orb';
  ball.data.shade_smooth();
  ball.data.materials.append(bead);

  // --- Light ------------------------------------------------------------------

  const collect = (name, objects) => {
    const group = D.collections.new(name);
    objects.forEach((ob) => group.objects.link(ob));
    return group;
  };
  const floor = D.objects.get('Floor');
  const tileOnly = collect('Lit by studio', Array.from(S.objects).filter((ob) => ob !== floor));
  const floorOnly = collect('Lit by floor streaks', [floor]);

  function area(name, hex, power, size, location, target, receivers = tileOnly) {
    const light = D.lights.new(name, 'AREA');
    light.shape = 'RECTANGLE';
    [light.size, light.size_y] = size;
    light.color = linear(hex);
    light.energy = power;
    const ob = D.objects.new(name, light);
    S.collection.objects.link(ob);
    ob.location = location;
    ob.rotation_euler = Vector(target).sub(Vector(location)).to_track_quat('-Z', 'Y').to_euler();
    ob.visible_camera = false;
    ob.light_linking.receiver_collection = receivers;
    return ob;
  }
  const middle = at(700, 660);
  area('Right key', '#a9bcff', 9, [0.5, 3], [3, -1.2, 1.6], middle);
  area('Left strip', '#6f8dff', 5, [0.3, 3], [-3, -1, 1.4], middle);
  area('Top softbox', '#c4ccff', 8, [2.6, 0.5], [0.5, -0.6, 3.6], middle);
  const rimOnly = collect('Lit by glints', [D.objects.get('Glass rim')]);
  area('Glint top', '#ffffff', 10, [0.9, 0.12], [0.9, -2.2, 3.4], middle, rimOnly);
  area('Glint left', '#cfe0ff', 8, [0.1, 1.2], [-2.8, -2.4, 1.6], middle, rimOnly);
  area('Glint right', '#ffffff', 8, [0.1, 1.2], [2.8, -2.4, 1.3], middle, rimOnly);
  area('Glint low', '#ffd9b0', 5, [1.2, 0.08], [0, -2.6, 0.06], middle, rimOnly);

  for (const [px, power, width] of [[265, 0.07, 0.3], [700, 0.1, 0.4], [1110, 0.03, 0.3]]) {
    const y = -0.7;
    const x = at(px, 0, y)[0];
    area(`Floor streak ${px}`, '#ff9a52', power, [width, 0.5], [x, y, 0.42], [x, -5, 0.2], floorOnly);
  }

  S.world = D.worlds.new('Night');
  S.world.use_nodes = true;
  {
    const nt = S.world.node_tree;
    nt.nodes.clear();
    const { node, out } = nodeKit(nt);
    const night = node('ShaderNodeBackground', { Color: rgba('#05080e') });
    const sky = node('ShaderNodeMixShader', { 0: throughGlass(node, out), 1: out(night), 2: out(studio(node, out)) });
    nt.links.new(sky.outputs[0], node('ShaderNodeOutputWorld').inputs.get('Surface'));
  }

  // --- Camera and output ------------------------------------------------------

  const lens = D.cameras.new('Camera');
  lens.sensor_width = 36;
  lens.lens = (36 * CAM_DISTANCE * PX) / 1400;
  lens.shift_y = (HORIZON - 700) / 1400;
  const cam = D.objects.new('Camera', lens);
  S.collection.objects.link(cam);
  cam.location = [0, -CAM_DISTANCE, CAM_HEIGHT];
  cam.rotation_euler = [Math.PI / 2, 0, 0];
  S.camera = cam;

  const comp = D.node_groups.new('Bloom', 'CompositorNodeTree');
  comp.interface.new_socket({ name: 'Image', in_out: 'OUTPUT', socket_type: 'NodeSocketColor' });
  const layers = comp.nodes.new('CompositorNodeRLayers');
  const glare = comp.nodes.new('CompositorNodeGlare');
  const output = comp.nodes.new('NodeGroupOutput');
  glare.inputs.get('Type').default_value = 'Bloom';
  glare.inputs.get('Threshold').default_value = 0.95;
  glare.inputs.get('Strength').default_value = 0.6;
  glare.inputs.get('Tint').default_value = rgba('#ffd9a6');
  glare.inputs.get('Size').default_value = 0.45;
  comp.links.new(layers.outputs.get('Image'), glare.inputs.get('Image'));
  comp.links.new(glare.outputs.get('Image'), output.inputs.get('Image'));
  S.compositing_node_group = comp;

  S.render.engine = engine;
  S.eevee.use_raytracing = true;
  S.eevee.taa_render_samples = samples;
  S.render.resolution_x = S.render.resolution_y = 1400;
  S.cycles.samples = samples;
  S.cycles.use_denoising = true;
  S.cycles.sample_clamp_indirect = 8;
  S.view_settings.view_transform = 'Standard';
  return {
    at, smooth, mix, toLinear, nodeKit, material, PX, SEGMENTS, CLIP, WAVE, ORB, SLICE, PEAK, LEVELS, BARS,
    rms, barAt, shapeBar, addBar, panelBase, addGlow, panelRings,
    rimObject, panelObject, barObjects, orbObject: ball, tileOnly,
  };
}
