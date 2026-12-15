/*
 * Copyright 2026 The Carpocratian Church of Commonality and Equality, Inc.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *      http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

// Captured from HanabiGame and HanabiAEC at f539ba7114a18f061fbc84ee725c9431ca20b821.
// AEC actions, with checks BEFORE each step and at termination. Includes the
// private deck; negative knowledge Sets were copied in insertion order.
export const hanabi09 = [
  {
    config: { numPlayers: 3, seed: 7 },
    score: 7, ending: "lives", names: "3b8bd999a423853c4dd8",
    actions: [20, 1, 10, 0, 21, 5, 0, 0, 0, 0, 0, 0, 0, 0],
    checks: [
      "3bbf16f48becfea16b84", "88aa48886095932557ee", "89fca6f85cff5184b358", "0d3fd66251df349a83be",
      "a6f7042249ff2def4334", "5c05160402e91666387d", "a73bb387cf28bf309651", "547419960a2dc2d46568",
      "9483318fdb2b5f9319f0", "ffd6f26346bdfc07d70f", "7350a04f488d36082d49", "055a21b55c76bfb82514",
      "0ea137a1a39acff39e5f", "b8cb2e53e03b52baa8a0", "ffda942f4d92974fc3b4",
    ],
  },
  {
    config: { numPlayers: 4, seed: 4294967295 },
    score: 0, ending: "deck", names: "6efdbd49a0b6221ef753",
    actions: [
      11, 12, 12, 12, 11, 12, 12, 12, 4, 5, 6, 7, 4, 5, 6, 7,
      11, 5, 11, 7, 11, 5, 11, 7, 11, 5, 11, 7, 11, 5, 11, 7,
      11, 5, 11, 7, 11, 5, 11, 7, 11, 5, 11, 7, 11, 5, 11, 7,
      11, 5, 11, 7, 11, 5, 11, 7, 11, 5, 11, 7, 11, 5, 11, 7,
      11, 5, 11, 7, 11, 5, 11,
    ],
    checks: [
      "ea68095a06089b0c7495", "5f7140586a6b7749f6a0", "3dcc31fd722cfab95aed", "48d1a4d0b4994b6a0e7d",
      "5af775998cbd6d54764a", "48fae229d5fe507c492c", "0bac2599db42e9b16208", "107704628d1bff555b55",
      "43594af4f2b269547b65", "3d71a7b771d4e10269ac", "b240e54dfb9778c7ae60", "e95e2336c643dc961f9d",
      "9fce23e3504f84d525ef", "e644fd766ff84174efc7", "e73989e3a9d77fe986b5", "d97b036a96a8b19e8991",
      "0f236816426a1724cf8d", "c05fb3d52aedbf8a4a17", "28f6d24cc060bbd62221", "48823502d1f7ea98ed8f",
      "446378dcaebd45a00e04", "dab8644473a887ba2780", "5ba8400e231c23338c9c", "0d3419ea1ba5f1d09340",
      "84d64947e6c6ecc32318", "5653ef684463e40c9637", "1cff9c77cf0e2d3112bb", "eb95f83037f2eb7e465c",
      "796aca574d7b49378aea", "859649cd45301a838b10", "e35dba63efa475d6f57d", "fc44f3b3331e73f87678",
      "45fa89fe7c1a05ac6e73", "a187d6c0b76db920be04", "7edb360f189bebb37e1f", "8294df9048dee7bc8692",
      "81948b31d776781f35c6", "1d42357525f702cf847b", "faf56741b88a2a777527", "af4a333d8cb49b721312",
      "a6670a234be3ccfa1f8c", "6ac1fd1c787e8b7db1c3", "c78129e54c240db12b78", "b27573f279f902a096f8",
      "b18be5501d6f19b2ea3e", "ca549984d8267740ab78", "2043f378970780f5441b", "c7d70fbe2c22e3d53a28",
      "ba619848983f8f971a1d", "68df1207ade32ddf01a8", "302ef5b16e14f1cb0441", "d804a046aa6a317d787d",
      "cfd48c184b708665954c", "2e816ddb61cb898993a5", "d201236d47c696ca6a1f", "45b242987da82f82c94e",
      "7aa837800ec932f92c01", "7f96638ee206048c1216", "d6e75d4e4fad6c17e628", "3609e462a142562fb1fe",
      "0a3ef407434018049c00", "5b03459074c49183d0e9", "3ce2523c2631dcb0e662", "32453f1b313fe79c3d92",
      "6fd7f4c38592486c787a", "fa622da89621bfaed769", "5145ef46d5d3e651be28", "7fdeb044420f4f0c3051",
      "1df6d5cf4ccfeb5f7041", "e903108dd3b8895a7ba8", "2b9070269f6234c0da79", "9dbcd3012c8d06e57f56",
    ],
  },
  {
    config: { numPlayers: 5, seed: 2 },
    score: 25, ending: "perfect", names: "26f42c7f5500b619d50a",
    actions: [
      12, 0, 0, 2, 1, 2, 4, 11, 0, 2, 4, 3, 0, 9, 2, 1, 2, 1, 4, 9,
      2, 2, 2, 0, 9, 3, 4, 1, 2, 9, 4, 8, 3, 4, 8, 3, 4, 3, 3, 1,
    ],
    checks: [
      "875dc8a1a937b40b0517", "a7875cd31ccca777f6de", "aaa6563aacf939b3e24b", "625ab5116a730a2bcabb",
      "b1059b1948658fe1e2a8", "ada9b7749cc4fcea2e90", "74860e34c9deaa0bdc86", "279b4ac73926677b2d38",
      "b06b8922b1498ccde8c1", "4f82a0f84efab77b450b", "adf7ffc77c76883660ae", "79b294058fc55be67e9f",
      "07c2ca959f62032436c8", "e6df8cc92f57a9c4c577", "fc9688ddda27ef4933b9", "00b3983de2296f3f332a",
      "8659a5cc27a5c039c890", "19045d6380f05ead0a1d", "642a1bbc3bb585c9d54e", "4bae14605b3fc0883df4",
      "480f481d58ae03eccfb7", "88b13c6a0c5fe69d5f8d", "173f73f2ed7f10b58ef2", "14f82788f459aef6ee95",
      "a175bbc9de0e21e4ce49", "bd010fa9125d2a5a92de", "a9096350e5506cb59551", "c0bb0271a2c97260c511",
      "ed9043712fa9a705a006", "aa9c1c4bd48a304214b5", "25cdbd4923c6b303a9af", "a715d671da4fea406720",
      "ffea4b63d468e66e7d37", "2d0619c7e080d26423da", "43f9a345de224336aa7c", "49241e7438773636fe5a",
      "f7120cb5046e69499b4b", "b711d107af4227955b55", "fde593f3f2bfbdef1770", "8e90af46bdac3dea2428",
      "2a0bc045158679fe5408",
    ],
  },
];
