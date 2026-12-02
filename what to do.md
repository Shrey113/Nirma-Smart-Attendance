Exactly! I recommend changing the architecture slightly. **The AI should never ask which batch the student belongs to.** It should extract every batch from the timetable, and your application's UI should let the student switch between A1, A2, A3 whenever they want.

This is much better because the AI generates the timetable only once. Batch selection becomes a frontend feature, not an AI conversation.

## **1. Improved JSON structure**

Add `available_batches` and `selected_batch` to the JSON.

Example:

```
{
  "timetable_title": "Classwise Time Table (ODD Term 2026-27)",
  "institution": "Nirma University",
  "branch": "1MCAA",
  "available_batches": ["A1", "A2", "A3"],
  "selected_batch": "ALL",
  "Monday": [
    {
      "course": "Web Technology",
      "type": "Practical",
      "batch": "A2",
      "start": "11:40",
      "end": "13:30"
    },
    {
      "course": "Object Oriented Programming",
      "type": "Practical",
      "batch": "A1",
      "start": "11:40",
      "end": "13:30"
    },
    {
      "course": "Operating System",
      "type": "Lecture",
      "batch": null,
      "start": "14:25",
      "end": "15:20"
    }
  ],
  "Tuesday": [],
  "Wednesday": [],
  "Thursday": [],
  "Friday": [],
  "Saturday": []
}
```

`selected_batch` is an application setting. The AI should always initialize it to `"ALL"`. The frontend can change it without generating new JSON.

## **2. How your UI should work**

I recommend a batch selector directly above the timetable.

**Weekly Timetable**

Synced

SELECT PRACTICAL BATCH

AllA1A2A3

Preview filter: Showing all batches and common lectures

**Monday**

All batches

**Web Technology**

11:40 – 13:30

A2

**Object Oriented Programming**

11:40 – 13:30

A1

**Operating System**

14:25 – 15:20

Common

Interactive example: change A1, A2, A3 to see how the timetable filters.

Expected behaviour:

- **ALL:** Show all classes from every batch.
- **A1:** Show A1 classes and common lectures.
- **A2:** Show A2 classes and common lectures.
- **A3:** Show A3 classes and common lectures.

The filter should work locally in JavaScript without another AI request.

## **3. Updated instructions to add to your AI prompt**

Add this section to your existing prompt. It is particularly important because it prevents the exact question shown in your screenshot.

# 11. AUTOMATIC BATCH DETECTION AND FRONTEND BATCH SELECTION

CRITICAL: NEVER ASK THE USER WHICH PRACTICAL BATCH THEY BELONG TO.

The application must support multiple practical batches dynamically.

The AI must extract ALL batches visible in the uploaded timetable, not just one student's batch.

For example:

- A1
- A2
- A3

These are examples only. Batch names must always be detected dynamically.

## A. Automatic Batch Detection

1. Inspect the entire timetable.
2. Identify every unique batch identifier.
3. Extract all batch-specific classes.
4. Preserve the correct batch for every individual class.
5. Never discard classes belonging to other batches.
6. Never ask the user to select A1, A2 or A3.
7. Never generate separate JSON responses for different batches.

## B. Common Classes

Some lectures may apply to all batches.

Use:

- "batch": "A1" for an A1-specific class.
- "batch": "A2" for an A2-specific class.
- "batch": "A3" for an A3-specific class.
- "batch": null for a clearly common class that applies to all batches.

Do not treat an unreadable or missing batch as a common class.

If the batch cannot be determined, ask for clarification only if it is essential.

## C. Dynamic Batch Options

Add this property to the root JSON:

"available_batches": ["A1", "A2", "A3"]

Rules:

- Automatically extract unique batch identifiers.
- Do not hardcode batch names.
- Do not include duplicate batch names.
- Sort batch identifiers consistently.
- If no batches exist, return an empty array.

## D. Selected Batch

Add:

"selected_batch": "ALL"

IMPORTANT:

- Always initialize this to "ALL".
- Never ask the user to select a batch during extraction.
- Never restrict JSON generation to one batch.
- The frontend controls the selected batch.
- Changing the selected batch must not require another AI request.

## E. Frontend Filtering Compatibility

The JSON must contain every extracted class.

The application will filter the classes using JavaScript:

- ALL: Display all batch-specific classes and common classes.
- A1: Display A1 classes and common classes.
- A2: Display A2 classes and common classes.
- A3: Display A3 classes and common classes.

The AI must not perform this filtering during JSON generation.

## F. Batch Selector UI Requirements

The application should dynamically create a batch selector using the "available_batches" array.

Requirements:

- Include an "All Batches" option.
- Generate one option for every detected batch.
- Do not hardcode A1, A2 or A3 in frontend code.
- Changing the selected option immediately updates the timetable.
- Preserve the selection during normal timetable viewing.
- Use the same original JSON as the data source.
- Common classes must remain visible for every selected batch.

## G. Critical Restrictions

NEVER:

- Ask which batch the user belongs to.
- Generate only one batch's timetable.
- Remove other batches' sessions.
- Guess the student's assigned batch.
- Generate separate AI responses for A1, A2 and A3.
- Assume that every class without a visible batch is common.

The application, not the AI conversation, is responsible for batch selection.

The final JSON must always contain the complete timetable for all detected batches.

## **4. Recommended final application architecture**

**Timetable Image / PDF**

Uploaded by student

**AI Extraction Engine**

Extracts every course, batch, time and metadata

**Complete JSON**

All batches + common classes + metadata

**JavaScript Batch Filter**

Filters locally without calling AI again

**Final Interactive Timetable**

Student can switch batches anytime

**My recommendation:** Keep one complete master timetable in your database. Store the selected batch separately as a user preference. This will make your timetable system scalable to different universities, branches and any number of practical batches without changing the AI prompt or frontend logic.