# Falcon's tests

Falcon has automatic tests in the `test` folder. Run them with this command:

```
node --test test/
```

All tests must pass before a change goes into Falcon. This is true for a change from a person and for a change that Falcon makes himself in the Workshop.

## Rules for every test

1. A new or changed test must fail without the change. It must pass with the change. A test that always passes shows nothing.
2. Use made-up data only. Do not use the owner's real names, files, messages, passwords or keys.
3. Do not remove a test. Do not skip a test. Do not mark a test as "todo". Do not make a test weaker.
4. If a test fails, correct the code. Do not change the test to make it pass. Change a test only when the owner asks for that change.
5. Do not use the network in a test. Do not spend money on an AI service in a test. Use stand-ins.
6. Do not touch the Falcon that the owner uses. Make a temporary folder for each test, and remove it at the end.

## What the Workshop checks

When Falcon changes himself in the Workshop, he does these checks before he asks the owner. He does them in a separate copy. The Falcon in use does not change.

1. All tests pass in the changed copy.
2. No test file was deleted.
3. No `test()` call was removed from a test file.
4. No `skip` or `todo` was added.
5. The number of tests that pass did not go down. Falcon compares it with the code before the change.
6. Each new or changed test file fails on the code before the change. Falcon runs it in a second temporary copy of that code.
7. The changed copy of Falcon starts.

If a check fails, the writer gets one chance to correct the change. If the check fails again, the change cannot be used.

If the owner asks to remove or skip a test, checks 2 to 5 do not stop the change. The Workshop tells the owner what was removed.

The reviewer (a second AI model) gets a list of what was checked. The reviewer then makes sure that the tests use made-up data and test what the owner asked.

## Keys and passwords

A change must not contain a key or a password. The Workshop examines each added line. If it finds something that looks like a key or a password, the owner cannot approve the change.

Test files in `test/fixtures` can contain made-up keys that only look real. The Workshop permits these. It never permits the owner's real keys, in any file.

## Cost

One repair has a limit (2 US dollars at the start). Before each step, Falcon adds the cost so far to a careful estimate of the next step. If the total is more than the limit, Falcon stops before that step. One step can still go a little over the limit, because the AI service tells the cost only at the end of a step.

If the price of a model is not known, the Workshop shows "price unknown". The limit then counts that step at a high price.
