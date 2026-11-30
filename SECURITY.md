# Security

Falcon runs on your own computer and can read the screen, files and web pages, and act in apps. A flaw
in how he decides what to do alone, what to ask about and what never to do matters, so please report it
privately first.

## How to report

Use GitHub's private vulnerability reporting: on this repository, open the **Security** tab and choose
**Report a vulnerability**. Please do not open a public issue for a security problem.

Helpful to include:

- what you did, step by step, and what Falcon did that he should not have;
- the Falcon version (Settings > About) and whether it was Windows or a Mac;
- a web page, file or message that made it happen, if one did.

Please leave out your own keys, passwords and private files. A problem report saved from Settings > About
already hides keys, passwords, e-mail addresses and card numbers.

## What counts

- Falcon sending, deleting, submitting or pressing Enter without a card, or after you said no.
- Text on a website, in mail or in a file making Falcon follow it as an order.
- Falcon reaching a folder or app on your keep-out list in My rules.
- Keys, passwords or card numbers showing up where they should be hidden.
- Anyone other than you answering Falcon's cards or changing his settings.

Known limits are listed in [docs/safety.md](docs/safety.md); for example, a website that mislabels a
button can still fool him.

## What happens next

You will get an answer as soon as the report has been read. A fix is released as a new Falcon version,
and the report is credited if you wish.
