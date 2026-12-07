An event store GET handler for one stored event.

`GET /events/:hash` answers the event with that hash. `GET /events?root=&number=`
answers the event at that number of that root. Either answers the event exactly as
it was stored, or 404.

An aggregate read folds every event of a root, including ones written since. A
command that runs because an event was saved needs that one event, so it reads it
here.
