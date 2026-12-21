# Course packs

Lessons in **Study** are not part of Accord's source code. Each module is a **course pack**: a zip file that an admin uploads, checks, previews and publishes. Changing a lesson needs no code, no rebuild and no restart.

## Changing a lesson

1. Open **Study → Course packs**, open the live version, and choose **Download to edit**.
2. Unzip it and edit the lesson's `.md` file in any text editor.
3. Zip the files again and choose **Upload a course pack**. Accord lists every problem it finds. Nothing is saved while there are errors.
4. Look at what changes, and preview any lesson as students will see it.
5. **Publish.** If something is wrong, **Undo** brings the previous version back.

For each lesson that changed, staff choose what students are told:

- **Box empty (a small fix):** people who finished the lesson stay finished.
- **“Tell students who finished it” (a real change):** the lesson shows as “Updated” for them.

## What stays when lessons change

- Progress belongs to the lesson's `id`. You can rename, move or rewrite a lesson and nobody loses their place. **Never reuse or change an `id`:** a new `id` is a new lesson.
- Someone in the middle of a lesson finishes the version they opened, for up to 7 days. After an undo they get the restored version.
- A lesson that is removed disappears from Study. If it comes back with the same `id`, it is still finished for those who had finished it.
- Publishing also replaces the module's text in the knowledge base, so search and AI drafts match the live lessons.

## What is in a pack

```
pack.json
lessons/01-mean.md
lessons/02-median.md
images/bars.png          optional
clips/mean.mp4           optional
quiz.json                optional
reference/slides.md      optional
```

`pack.json`:

```json
{
  "format": 1,
  "course": { "id": "statistics-for-data-science", "title": "Statistics for Data Science" },
  "module": { "id": "descriptive-statistics", "number": 1, "title": "Descriptive statistics" },
  "lessons": [
    { "id": "mean", "title": "The mean: share it out equally", "file": "lessons/01-mean.md", "minutes": 3, "source": "File 1, slide 3" },
    { "id": "median", "title": "The median: find the middle", "file": "lessons/02-median.md", "minutes": 3, "requires": ["mean"],
      "video": "clips/median.mp4", "captions": "clips/median.vtt", "poster": "clips/median.jpg" }
  ],
  "quiz": "quiz.json",
  "reference": ["reference/slides.md"]
}
```

| Field | Meaning |
|---|---|
| `course.id`, `module.id` | Permanent. A pack with the same two IDs is a new version of that module. Another `course.id` is another course. |
| `module.number` | The order of modules in the course |
| `lessons` | In the order students should take them |
| `minutes` | A whole number. Study uses it to fill the time a student has. 2 to 5 works best |
| `requires` | Lessons to finish first. They must come earlier in the same pack |
| `source` | Shown at the end of the lesson, so students can find the original |
| `video`, `captions`, `poster` | A clip shown before the text. MP4 or WebM, WebVTT, and a picture |
| `quiz` | Practice questions. Students can skip any of them, or all of them, and they never affect progress |
| `reference` | Text that only search and the AI use, such as typed-up handwritten slides |

IDs use lowercase letters, numbers and single dashes.

Packs teach. Assessed work, such as case studies, discussion questions and official test questions, does not go in them. Write practice questions from the course material instead.

### Practice questions

`quiz.json` is a list. The answers are shown in a random order each time:

```json
[
  {
    "id": "q1",
    "question": "What is the median of 3, 9 and 4?",
    "answer": "4",
    "wrong": ["9", "5.3", "3"],
    "why": "In order they are 3, 4, 9, and 4 is in the middle.",
    "lesson": "median"
  }
]
```

`lesson` is optional. It is offered to students who got the question wrong or skipped it.

## Writing a lesson

Lessons are Markdown. A line with only `---` starts a new screen, so students see one idea at a time.

- Headings, lists, quotes, links, **bold**, *italic*, `code` and code blocks
- Tables, with `|` between the columns
- Pictures from the pack: `![Bars showing five salaries](../images/bars.png)`. The description is read out to people who cannot see it. PNG, JPEG, GIF and WebP
- Formulas, in LaTeX. Break long ones over two lines so that they fit a phone:

````
```math
\begin{aligned}
\bar{x} &= \frac{1+2+4+6+7}{5} \\
&= 4
\end{aligned}
```
````

HTML is shown as plain text.

## Clips from Vidifier

**Download everything (.zip)** in Vidifier gives an `.mp4`, a `.vtt` and `thumbnail.jpg`. Copy them into the pack and name them in the lesson as `video`, `captions` and `poster`. A clip that did not change is not stored again.

## Limits

The zip, and each file in it, can be up to `MAX_UPLOAD_MB` (default 50). The files can be up to four times that once unpacked. Behind nginx, `client_max_body_size` must allow the same size. A pack can hold 200 lessons.

## How a session is chosen

Study takes unfinished lessons first, then the next ones in order whose required lessons are done, and never goes over the student's time. It moves to the next module only when everything in the current one is finished or in the session. This is plain code in `server/src/study/plan.ts`; no AI is involved.
