`settled` waits until every finite animation on its selector's first match, on an element inside it, or on an element around it has finished. Infinite animations, such as a belt's running tread, are ignored. It fails if the selector matches nothing within 5 s, or if those animations are still running 5 s later.

`receipt-finish-*` and the other `finish()` scenes settle the job card before `stays` takes its first measurement, so the page's own fade-in can't count as the card moving.
