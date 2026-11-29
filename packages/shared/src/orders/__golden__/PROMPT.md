# Make this video

Read `CLAUDE.md` first. It holds the rules of this folder.

## Brief

- Topic: Launch of the studio
- Language of everything spoken and written in the video: pt-BR
- Target duration: 45 s (allowed 30 s to 60 s)
- Key messages (the owner's own statements; say each one):
  - Runs on one Mac

### Owner instructions

````markdown
Keep it calm.
````

## Every item below is required

The owner picked each of these for this video. Each one must visibly or audibly shape the result, and `output/report.json` must say where and how for every one of them. An item left out stops the delivery.

### Prompt: Item writer@2 (`writer@2`)

- Use (required): Follow these instructions. Its full text is below.

````markdown
Open with the result.
```
code
```
````

### Skill: Item hook-skill@1 (`hook-skill@1`)

- Use (required): This skill is installed in .claude/skills/hook-skill. Load it and follow its method while you make the video.

### Voice: Item voice@1 (`voice@1`)

- Use (required): All narration is spoken in this voice. You never call it yourself: write the narration in output/script.json and the studio voices it into voice/.

### Visual: Item logo@1 (`logo@1`)

- Use (required): Show this image on screen in at least one scene. Files: `assets/logo-1.png`.

### Style reference: Item ref-video@1 (`ref-video@1`)

- Use (required): Match the style its analysis describes (`analyses/ref-video-1.md`): pacing, framing, look. Never copy its content. Files: `assets/ref-video-1.png`.

## Turn 1: the script

1. Read every file listed above, the analyses in `analyses/` and the skills in `.claude/skills/`.
2. Write `output/script.json`: 3 to 8 scenes, each with a `sceneId`, its `narration` (at most 2.6 words per second of the scene), the `visual` (what is on screen, naming the files) and the `refs` of the items it uses.
3. Stop there. The studio voices the narration and then gives you the next turn.

Shape of `output/script.json`:

````json
{
  "format": 1,
  "scenes": [
    {
      "sceneId": "hook",
      "narration": "Spoken line for this scene.",
      "visual": "What is on screen and which files.",
      "refs": [
        "asset-id@1"
      ]
    }
  ]
}
````
