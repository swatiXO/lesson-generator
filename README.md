# Lesson generator

Turns a list of learning outcomes into a full maths chapter: lessons, practice, a video script and a unit test, as Word, PDF and PowerPoint files. It runs on a local language model, and a second pass checks the answers before anything is accepted.

![The start page, with learning outcomes entered](docs/start.png)

## What it does

1. Plans the chapter and assigns every learning outcome to a lesson.
2. Writes each lesson section by section, streaming to the page.
3. Checks each section, solves its questions again from scratch, and rewrites it if something is wrong.
4. Adds pictures: drawn diagrams for geometry, web images for the rest.
5. Builds a zip with the documents and a manifest listing anything a person still needs to review.

## How it works

```
learning outcomes -> chapter plan -> any outcome missing? ask again
for each section:
  textbook passages (ChromaDB, optional) -> write -> audit -> solve the answers independently
      problem found -> rewrite with the problem described (up to 3 tries) -> still wrong? flag it
-> Word, PDF and PowerPoint -> zip + manifest.json
```

- **Node.js and Express**, Ollama for the model, Puppeteer for PDFs and diagrams, `docx` and `pptxgenjs` for files.
- **Python and ChromaDB** for the optional textbook search. No textbooks are included.
- **Work is saved after every section,** so a crash loses only the section in progress.

## How to run it

Needs Node.js 22+ and [Ollama](https://ollama.com).

```bash
npm install
ollama pull qwen3:14b
cp .env.example .env
npm start                     # http://localhost:3000
```

To ground lessons in your own textbooks, put PDFs in `textbooks/` with names like `Grade4_Maths.pdf`, then:

```bash
pip install -r requirements.txt
python ingest.py              # scanned pages also need Tesseract
```

Tests: `npm test`. They run the whole pipeline against a scripted model.

## One hard problem: a model that marks its own homework

The model writes the questions and the answer key together, so a wrong answer looks just as sure as a right one. Asking "is this correct?" with the answer in view tends to get a yes.

The checker is a separate call, told to solve each question from scratch before comparing. If it disagrees, the section is rewritten with the question, the stated answer and the computed answer spelled out. After three tries, the section ships with a visible flag instead of a silent error.

The checker is the same model, so it can be wrong too. It reduces wrong answers and does not rule them out.

## Security notes

- The app has no login. It listens on this computer only and refuses requests from other sites.
- Pages rendered for PDFs and diagrams hold model output, so scripts and network access are blocked there. A test tries to break out.
- An uploaded bundle can only refer to images this app made.

## Known limits

- Slow: every section takes several model calls. Use a GPU.
- Prompts are written for Pakistan's maths curriculum. Other subjects are lightly supported.
- If the checker returns unusable output, the section is accepted and the failure is logged.
- Web images come from Openverse or Google. Check each licence before publishing a lesson.
- One job at a time.
