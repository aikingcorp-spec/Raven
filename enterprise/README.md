# Enterprise modules

This folder is reserved for modules under the [Raven Enterprise License](LICENSE). It is empty today: everything Raven does now is outside it and licensed under Apache-2.0.

Development, testing, evaluation and personal non-commercial use are free. Commercial use of a module in this folder needs an agreement with the owner of this repository. Open an issue to ask for one.

Rules for this folder

- The rest of Raven must build, test and run without it. Code outside may offer an extension point but must not import from here.
- Code already published under Apache-2.0 is not moved here.
- Each module says in its own README what it does and which license applies to its dependencies.
