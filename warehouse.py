import json
from contextlib import contextmanager
import sqlite3, grpc, os
from concurrent.futures import ThreadPoolExecutor
import stock_pb2_grpc as rpc
from stock_pb2 import Item

@contextmanager
def db():
    con = sqlite3.connect(os.getenv("STOCK_DB","stock.db"), isolation_level=None)
    try:
        with con:
            yield con
    finally:
        con.close()

def trace(context, event):
    metadata = dict(context.invocation_metadata())
    print(json.dumps({"service":"warehouse", "event":event,
                      "trace":metadata.get("x-correlation-id")}), flush=True)


class Store(rpc.StockServicer):
    def Get(self,r,c):
        trace(c, "Get")
        with db() as con:
            row=con.execute("select qty from stock where id=?", (r.id,)).fetchone()
            return Item(id=r.id,qty=row[0] if row else 0)

    def Reserve(self,r,c):
        trace(c, "Reserve")
        with db() as con:
            con.execute("begin immediate")
            con.execute("insert into tickets values(?,?)",(r.key,r.SerializeToString()))
            for item in r.items:
                if item.qty<=0 or not con.execute("update stock set qty=qty-? where id=? and qty>=?",(item.qty,item.id,item.qty)).rowcount:
                    c.abort(grpc.StatusCode.FAILED_PRECONDITION,"Insufficient stock")
            return Item()

    def Return(self,r,c):
        trace(c, "Return")
        with db() as con:
            con.execute("begin immediate")
            if r.key:
                row=con.execute("delete from tickets where id=? returning data",(r.key,)).fetchone()
                if not row: return Item()
                r.ParseFromString(row[0])
            for i in r.items:
                con.execute("insert into stock values(?,?) on conflict(id) do update set qty=qty+excluded.qty",(i.id,i.qty))
            return Item()

with db() as con:
    con.executescript("create table if not exists stock(id text primary key,qty integer check(qty>=0));create table if not exists tickets(id text primary key,data blob)")
server=grpc.server(ThreadPoolExecutor(12))
rpc.add_StockServicer_to_server(Store(),server)
server.add_insecure_port(os.getenv("BIND","127.0.0.1:50051"))
server.start()
print("ready",flush=True)
server.wait_for_termination()
