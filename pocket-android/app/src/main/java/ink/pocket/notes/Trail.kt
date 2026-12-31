package ink.pocket.notes

import org.json.JSONObject

/** Scroll offsets refer to stable item IDs, never a row number from another board. */
class Trail(private val data:JSONObject=JSONObject()) {
    val level get()=data.optString("level","")
    val camera get()=data.optJSONObject("view")?.let { view->
        Camera(view.getDouble("x").toFloat(),view.getDouble("y").toFloat(),view.getDouble("zoom").toFloat().coerceIn(.05f,2.5f))
    }
    private val anchors=data.optJSONObject("anchors") ?: JSONObject().also { data.put("anchors",it) }
    fun put(level:String,id:String,offset:Int) {
        anchors.put(level,JSONObject().put("id",id).put("offset",offset))
    }
    fun forget(level:String) { anchors.remove(level) }
    fun anchor(level:String,items:List<JSONObject>):Pair<Int,Int>? {
        val anchor=anchors.optJSONObject(level) ?: return null
        val index=items.indexOfFirst { it.uid==anchor.optString("id") }
        return if(index<0)null else index to anchor.optInt("offset")
    }
    fun encode(level:String,camera:Camera?):String {
        data.put("level",level)
        camera?.let { data.put("view",JSONObject().put("x",it.cx.toDouble()).put("y",it.cy.toDouble())
            .put("zoom",it.scale.toDouble())) }
        return data.toString()
    }
}
