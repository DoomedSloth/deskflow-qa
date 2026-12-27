import argparse
import os
import time
import webbrowser
from pathlib import Path
from threading import Timer

import uvicorn

from desk.api import create_app
from desk import storage


def build(path, demo):
    fresh = not Path(path).exists()
    app = create_app(path)
    if fresh and demo:
        now = int(time.time())
        with storage.connection(path,write=True) as db:
            storage.create(db, "ira", "How do I change my delivery address?", "low",
                           "I need to use a different address for an order I just placed.", now-3000)
            storage.apply(db,1,"nina","claim",1,None,now-2800)
            storage.apply(db,1,"nina","reply",2,"You can change the address under My orders.",now-2400)
            storage.apply(db,1,"nina","resolve",3,None,now-2300)
            storage.create(db,"oleg","November report is incomplete","urgent",
                           "The export is missing the last day of the month.",now-1500)
            storage.create(db,"ira","Notification settings","normal",
                           "How do I get alerts for new comments only?",now-1100)
            storage.apply(db,3,"mark","claim",1,None,now-900)
            storage.create(db,"oleg","Attachment will not open","urgent",
                           "I see a blank page when I open the attachment.",now-230)
    return app


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--db", default=os.environ.get("DESK_DB","data/desk.sqlite3"))
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8774)
    parser.add_argument("--empty", action="store_true")
    parser.add_argument("--open", action="store_true")
    args = parser.parse_args()
    app = build(args.db, not args.empty)
    if args.open:
        Timer(1.0,webbrowser.open,args=(f"http://127.0.0.1:{args.port}/",)).start()
    uvicorn.run(app,host=args.host,port=args.port)
