package dev.wealthwallet.app;

import android.content.Context;
import android.database.sqlite.SQLiteDatabase;
import android.database.sqlite.SQLiteOpenHelper;
import com.getcapacitor.JSObject;
import org.json.JSONArray;
import org.json.JSONObject;

// JS stages a complete validated revision. SQLite publishes it atomically.
final class WalletDb extends SQLiteOpenHelper {
    private static final String[] TABLES = {"ledgers","accounts","snapshots","records","rates","templates"};

    WalletDb(Context context) { this(context,"wallet.db"); }

    WalletDb(Context context, String name) {
        super(context, name, null, 2);
    }

    @Override public void onConfigure(SQLiteDatabase db) {
        db.setForeignKeyConstraintsEnabled(true);
    }

    @Override public void onCreate(SQLiteDatabase db) {
        db.execSQL("CREATE TABLE state(revision INTEGER NOT NULL)");
        db.execSQL("INSERT INTO state VALUES(0)");
        db.execSQL("CREATE TABLE ledgers(id INTEGER PRIMARY KEY, payload TEXT NOT NULL)");
        db.execSQL("CREATE TABLE accounts(id INTEGER PRIMARY KEY, payload TEXT NOT NULL, ledger INTEGER NOT NULL REFERENCES ledgers(id), UNIQUE(id,ledger))");
        db.execSQL("CREATE INDEX by_ledger ON accounts(ledger)");
        db.execSQL("CREATE TABLE snapshots(id INTEGER PRIMARY KEY, payload TEXT NOT NULL, account INTEGER NOT NULL REFERENCES accounts(id), day TEXT NOT NULL, balance INTEGER NOT NULL, UNIQUE(account,day))");
        db.execSQL("CREATE TABLE records(id INTEGER PRIMARY KEY, payload TEXT NOT NULL, ledger INTEGER NOT NULL REFERENCES ledgers(id), account INTEGER, day TEXT NOT NULL, amount INTEGER NOT NULL, FOREIGN KEY(account,ledger) REFERENCES accounts(id,ledger))");
        db.execSQL("CREATE INDEX by_day ON records(ledger,day)");
        db.execSQL("CREATE TABLE rates(id INTEGER PRIMARY KEY, payload TEXT NOT NULL)");
        onUpgrade(db,1,2);
    }

    @Override public void onUpgrade(SQLiteDatabase db, int oldVersion, int target) {
        if (oldVersion < 2) {
            db.execSQL("ALTER TABLE state ADD COLUMN templateRevision INTEGER NOT NULL DEFAULT 0");
            db.execSQL("CREATE TABLE templates(id TEXT PRIMARY KEY NOT NULL, payload TEXT NOT NULL, position INTEGER UNIQUE NOT NULL)");
        }
    }

    JSObject read() throws Exception {
        var db = getReadableDatabase();
        db.beginTransactionNonExclusive();
        try {
            var result = new JSObject();
            var data = new JSObject();
            try (var c = db.rawQuery("SELECT revision,templateRevision FROM state",null)) {
                c.moveToFirst();
                result.put("revision",c.getLong(0));
                data.put("templateRevision",c.getLong(1));
            }
            for (String table: TABLES) {
                var rows = new JSONArray();
                String sql = switch (table) {
                    case "accounts" -> "SELECT a.payload FROM accounts a JOIN ledgers l ON a.ledger=l.id ORDER BY a.id";
                    case "templates" -> "SELECT payload FROM templates ORDER BY position";
                    case "snapshots" -> "SELECT payload,balance FROM snapshots ORDER BY id";
                    case "records" -> "SELECT payload,amount FROM records ORDER BY id";
                    default -> "SELECT payload FROM " + table + " ORDER BY id";
                };
                try (var c = db.rawQuery(sql,null)) {
                    while (c.moveToNext()) {
                        var row = new JSONObject(c.getString(0));
                        if (c.getColumnCount()>1) row.put(c.getColumnName(1),c.getString(1));
                        rows.put(row);
                    }
                }
                data.put(table,rows);
            }
            db.setTransactionSuccessful();
            return result.put("data",data);
        } finally { db.endTransaction(); }
    }

    void write(int revision, JSONObject data) throws Exception {
        var db = getWritableDatabase();
        db.beginTransaction();
        try {
            try (var c = db.rawQuery("SELECT revision FROM state WHERE revision=?",new String[]{String.valueOf(revision)})) {
                if (!c.moveToFirst()) throw new IllegalStateException("Stale revision");
            }
            for (int i=TABLES.length-1;i>=0;i--) db.delete(TABLES[i],null,null);
            for (String table: TABLES) {
                JSONArray rows = data.has(table) ? data.getJSONArray(table) : new JSONArray();
                if (rows.length()>5000) throw new IllegalArgumentException();
                for (int i=0;i<rows.length();i++) {
                    var row = rows.getJSONObject(i);
                    Object id = row.get("id");
                    Object[] values = switch (table) {
                        case "accounts" -> new Object[]{id,row.toString(),row.getLong("ledger_id")};
                        case "snapshots" -> new Object[]{id,row.toString(),row.getLong("account_id"),
                            row.getString("snapshot_date"),Long.parseLong(row.getString("balance"))};
                        case "records" -> new Object[]{id,row.toString(),row.getLong("ledger_id"),
                            row.isNull("account_id") ? null : row.getLong("account_id"),
                            row.getString("record_date"),Long.parseLong(row.getString("amount"))};
                        case "templates" -> new Object[]{id,row.toString(),i};
                        default -> new Object[]{id,row.toString()};
                    };
                    db.execSQL("INSERT INTO "+table+" VALUES(?" + ",?".repeat(values.length-1)+")",values);
                }
            }
            db.execSQL("UPDATE state SET revision=revision+1, templateRevision=?",new Object[]{data.optInt("templateRevision")});
            db.setTransactionSuccessful();
        } finally { db.endTransaction(); }
    }
}
