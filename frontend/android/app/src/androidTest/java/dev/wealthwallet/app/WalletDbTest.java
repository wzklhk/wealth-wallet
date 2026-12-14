package dev.wealthwallet.app;

import static org.junit.Assert.*;
import android.database.sqlite.SQLiteConstraintException;
import androidx.test.platform.app.InstrumentationRegistry;
import org.json.JSONObject;
import org.junit.Test;
import java.util.UUID;

public class WalletDbTest {
    @Test public void migrateV1() throws Exception {
        var context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        String name = "migration-" + UUID.randomUUID() + ".db";
        try {
            try (var db = context.openOrCreateDatabase(name,0,null)) {
                db.execSQL("CREATE TABLE state(revision INTEGER NOT NULL)");
                db.execSQL("INSERT INTO state VALUES (7)");
                db.execSQL("CREATE TABLE ledgers(id INTEGER PRIMARY KEY, payload TEXT NOT NULL)");
                db.execSQL("INSERT INTO ledgers VALUES(1,'legacy')");
                db.setVersion(1);
            }
            try (var store = new WalletDb(context,name)) {
                var db = store.getWritableDatabase();
                assertEquals(2,db.getVersion());
                try (var c = db.rawQuery("SELECT revision,templateRevision,payload FROM state,ledgers",null)) {
                    assertTrue(c.moveToFirst());
                    assertEquals(7,c.getInt(0));
                    assertEquals(0,c.getInt(1));
                    assertEquals("legacy",c.getString(2));
                }
                assertEquals(0,android.database.DatabaseUtils.queryNumEntries(db,"templates"));
            }
        } finally { context.deleteDatabase(name); }
    }

    @Test public void persistsAndRejectsPartialBatch() throws Exception {
        var context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        String name = "test-" + UUID.randomUUID() + ".db";
        try {
            var data = new JSONObject("{ledgers:[{id:1}],accounts:[{id:1,ledger_id:1}],"
                + "snapshots:[{id:1,account_id:1,snapshot_date:'2025-01-01',balance:'9007199254740993'}],"
                + "templates:[{id:'0001',name:'家庭'}],records:[{id:1,ledger_id:1,"
                + "record_date:'2025-01-01',amount:'-99999999999999999'}],"
                + "rates:[{id:1,rate:'7.1234567890123456'}]}");
            try (var store = new WalletDb(context,name)) {
                assertEquals(0,store.read().getInt("revision"));
                store.write(0,data);
            }
            try (var store = new WalletDb(context,name)) {
                data.getJSONArray("accounts").getJSONObject(0).put("ledger_id",999);
                assertThrows(SQLiteConstraintException.class,()->store.write(1,data));
                var saved = store.read();
                assertEquals(1,saved.getInt("revision"));
                var wallet = saved.getJSONObject("data");
                assertEquals("家庭",wallet.getJSONArray("templates").getJSONObject(0).getString("name"));
                assertEquals("-99999999999999999",wallet.getJSONArray("records").getJSONObject(0).getString("amount"));
                assertEquals("7.1234567890123456",wallet.getJSONArray("rates").getJSONObject(0).getString("rate"));
                assertEquals("9007199254740993",wallet.getJSONArray("snapshots").getJSONObject(0).getString("balance"));
            }
        } finally { context.deleteDatabase(name); }
    }
}
